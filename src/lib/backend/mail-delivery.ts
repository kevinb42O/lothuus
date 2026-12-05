import { withStore } from './cloud';
import { reservationMailConfig } from './mail-config';
import type { Mail } from './types';

const retryDelay = 5 * 60_000;
// Resend retains idempotency keys for 24 hours. Stop retries before that window closes.
const retryWindow = 23 * 60 * 60_000;

export async function deliverReservationMail(reservationId?: string) {
  const config = reservationMailConfig();
  if (!config) return { sent: 0, failed: 0 };

  const now = Date.now();
  const messages = await withStore(store => {
    const due: Mail[] = [];
    // The outbox is newest first. Lease the oldest messages before calling Resend.
    for (const mail of store.emails.toReversed()) {
      if (mail.status !== 'queued' || !mail.delivery || (reservationId && mail.reservationId !== reservationId)) continue;
      if (mail.delivery.nextAttemptAt > now) continue;
      if (mail.delivery.firstAttemptAt && now - mail.delivery.firstAttemptAt >= retryWindow) {
        mail.status = 'failed';
        continue;
      }
      mail.delivery.firstAttemptAt ??= now;
      mail.delivery.nextAttemptAt = now + retryDelay;
      due.push(mail);
      if (due.length === 5) break;
    }
    return due;
  });

  const outcomes: { id: string; status: 'sent' | 'failed'; providerId?: string }[] = [];
  for (const mail of messages) {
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
      if (!mail?.delivery || mail.status !== 'queued') continue;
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
