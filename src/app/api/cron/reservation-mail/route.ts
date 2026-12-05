import { timingSafeEqual } from 'node:crypto';
import { deliverReservationMail } from '@/lib/backend/mail-delivery';

export const runtime = 'nodejs';
export const maxDuration = 90;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const actual = Buffer.from(request.headers.get('authorization') || '');
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return Response.json({ error: 'Niet toegestaan.' }, { status: 401 });
  }
  try {
    return Response.json(await deliverReservationMail(), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ failed: true }, { status: 503 });
  }
}
