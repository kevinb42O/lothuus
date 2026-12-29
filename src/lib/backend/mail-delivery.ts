import { withStore } from './cloud';
import { reservationMailConfig } from './mail-config';
import { currentReservationMail } from './service';

const retryDelay = 5 * 60_000;
// Resend retains idempotency keys for 24 hours. Stop retries before that window closes.
const retryWindow = 23 * 60 * 60_000;

export async function deliverReservationMail(reservationId?: string) {
  const config = reservationMailConfig();
  if (!config) return { sent: 0, failed: 0 };

  const outcomes: { id: string; status: 'sent' | 'failed'; providerId?: string }[] = [];
  for (let count = 0; count < 5; count++) {
    // Validate and lease only the next message. The order can change while the
    // provider is processing the preceding message, even in the same batch.
    const mail = await withStore(store => {
      const now = Date.now();
      for (let i = store.emails.length - 1; i >= 0; i--) {
        const candidate = store.emails[i];
        if (candidate.status !== 'queued' || !candidate.delivery || (reservationId && candidate.reservationId !== reservationId)) continue;
        if (candidate.delivery.nextAttemptAt > now) continue;
        // Old outboxes could retain the original instruction after a resend.
        // Mails are newest first, including entries created in the same second.
        const superseded = store.emails.some((mail, index) => index < i && mail.reservationId === candidate.reservationId
          && mail.kind === candidate.kind && (mail.status === 'queued' || mail.status === 'sent'));
        if (superseded || !currentReservationMail(store, candidate)) {
          candidate.status = 'revoked';
          continue;
        }
        if (candidate.delivery.firstAttemptAt && now - candidate.delivery.firstAttemptAt >= retryWindow) {
          candidate.status = 'failed';
          continue;
        }
        candidate.delivery.firstAttemptAt ??= now;
        candidate.delivery.nextAttemptAt = now + retryDelay;
        return candidate;
      }
    });
    if (!mail) break;
    const delivery = mail.delivery!;
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `lothuus/${mail.id}`,
        },
        body: JSON.stringify({
          from: delivery.from,
          to: [mail.to],
          reply_to: delivery.replyTo,
          subject: mail.subject,
          text: mail.body,
        }),
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (response.ok) {
        const payload = await response.json() as { id?: string };
        if (payload.id) outcomes.push({ id: mail.id, status: 'sent', providerId: payload.id });
      } else if (response.status < 500 && ![408, 409, 429].includes(response.status)) {
        outcomes.push({ id: mail.id, status: 'failed' });
        console.warn('LOTHUUS: Resend heeft een bericht geweigerd.', response.status);
      }
    } catch {
      console.warn('LOTHUUS: verzendpoging wordt opnieuw ingepland.');
    }
  }

  if (outcomes.length) await withStore(store => {
    for (const outcome of outcomes) {
      const mail = store.emails.find(message => message.id === outcome.id);
      if (!mail?.delivery) continue;
      // If the provider accepted an in-flight message, don't claim that a
      // later correction prevented that delivery. The old link stays invalid.
      if (mail.status !== 'queued' && !(mail.status === 'revoked' && outcome.status === 'sent')) continue;
      mail.status = outcome.status;
      if (outcome.providerId) mail.delivery.providerId = outcome.providerId;
    }
  });
  return { sent: outcomes.filter(outcome => outcome.status === 'sent').length, failed: outcomes.filter(outcome => outcome.status === 'failed').length };
}

export async function tryReservationMail(reservationId?: string) {
  try {
    await deliverReservationMail(reservationId);
  } catch {
    // The reservation is already saved. The scheduled job can pick up the outbox.
    console.error('LOTHUUS: de e-mailuitbox kon niet worden verwerkt.');
  }
}
