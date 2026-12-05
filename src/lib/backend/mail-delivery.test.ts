import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deliverReservationMail } from './mail-delivery';
import { transact } from './repository';
import type { Mail } from './types';

test('outbox protects preview messages and retries with the original provider idempotency key', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'lothuus-mail-'));
  const env = { LOTHUUS_DATA_DIR: directory, BACKEND_MODE: 'local', RESEND_API_KEY: 'test-key', RESEND_FROM: 'LOTHUUS <test@example.com>', VERCEL_ENV: 'production' };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    rmSync(directory, { recursive: true, force: true });
  });

  const message: Mail = {
    id: 'notice-1', reservationId: 'reservation-1', kind: 'customer', status: 'queued',
    to: 'buyer@example.com', body: 'Testreservering', subject: 'Bevestiging',
    createdAt: new Date().toISOString(),
    delivery: { from: env.RESEND_FROM, replyTo: 'reply@example.com', nextAttemptAt: 0 },
  };
  transact(store => { store.emails.push({ ...message, id: 'preview-1', status: 'preview', delivery: undefined }, message); });

  const requests: { key: string | null; body: string }[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    requests.push({ key: new Headers(init.headers).get('Idempotency-Key'), body: String(init.body) });
    return requests.length === 1 ? Response.json({}, { status: 429 }) : Response.json({ id: 'provider-1' });
  });

  await Promise.all([deliverReservationMail(), deliverReservationMail()]);
  assert.equal(requests.length, 1);
  assert.deepEqual(transact(store => store.emails.map(mail => mail.status)), ['preview', 'queued']);
  transact(store => { store.emails[1].delivery!.nextAttemptAt = 0; });

  await deliverReservationMail(message.reservationId);
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(requests[0].key, 'lothuus/notice-1');
  assert.equal(JSON.parse(requests[0].body).reply_to, 'reply@example.com');
  assert.equal(transact(store => store.emails[1].delivery!.providerId), 'provider-1');
  await deliverReservationMail();
  assert.equal(requests.length, 2);
  assert.deepEqual(transact(store => store.emails.map(mail => mail.status)), ['preview', 'sent']);
});
