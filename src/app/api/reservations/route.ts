import { after, NextRequest, NextResponse } from 'next/server';
import { recordHearts } from '@/lib/hearts/server';
import { tryReservationMail } from '@/lib/backend/mail-delivery';
import { withStore } from '@/lib/backend/cloud';
import { readJson, sameOrigin, throttle } from '@/lib/backend/auth';
import { BusinessError, checkout, hash, publicReservation, reserve, safeError } from '@/lib/backend/service';
import type { Store } from '@/lib/backend/types';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function mailQueued(s: Store, id: string) {
  const latest = s.emails.find(mail => mail.reservationId === id && mail.kind === 'customer');
  return !!latest && (latest.status === 'queued' || latest.status === 'sent')
    && latest.to === s.reservations.find(r => r.id === id)?.contact.email;
}
export async function POST(request: NextRequest) {
  let orderAttempt = false;
  try {
    sameOrigin(request);
    const input = await readJson(request);
    if (input.operation === 'status') {
      await throttle(request, 'reservation-status', 300);
      if (typeof input.token !== 'string' || !/^[a-f0-9]{64}$/.test(input.token)) throw new BusinessError('Deze reserveringslink is niet geldig.', 404);
      return NextResponse.json(await withStore(s => {
        const r = s.reservations.find(r => r.tokenHash === hash(input.token));
        if (!r) throw new BusinessError('Reservering niet gevonden.', 404);
        return { ...publicReservation(r), mailQueued: mailQueued(s, r.id) };
      }), { headers: { 'Cache-Control': 'no-store' } });
    }
    await throttle(request, 'reserve', 30);
    orderAttempt = true;
    const result = await withStore(s => {
      const reservation = 'items' in input ? checkout(s, input) : reserve(s, input);
      return { ...reservation, mailQueued: mailQueued(s, reservation.id) };
    });
    if (result.mailQueued) after(() => tryReservationMail(result.id));
    if (input.measurement && result.token) {
      try { await recordHearts({ operation: 'order', browser: input.measurement.browser, sequence: input.measurement.sequence, token: result.token }); }
      catch { console.error('LOTHUUS: hartjes na reservering niet gesynchroniseerd.'); }
    }
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    const error = safeError(e);
    // A rate limit before looking up the original key cannot resolve a lost response.
    const rejected = orderAttempt && error.status < 500;
    return NextResponse.json({ error: error.message, rejected }, { status: error.status, headers: { 'Cache-Control': 'no-store' } });
  }
}
