import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { deliverReservationMail } from './mail-delivery';
import { transact } from './repository';
import { checkout, command, hash } from './service';
import type { TestContext } from 'node:test';

function setupMailbox(t: TestContext) {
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

  const input = {
    items: [{ itemId: 'K001', expectedVersion: 1, expectedPrice: null }],
    contact: { name: 'Klant', email: 'buyer@example.com', phone: '', channel: 'email' },
    termsVersion: '1', accepted: true, website: '', key: randomUUID(), message: '',
  };
  const result = transact(store => {
    Object.assign(store.settings, { replyTo: 'reply@example.com', beneficiary: 'Test', iban: 'BE68539007547034' });
    const result = checkout(store, input);
    // The owner message remains a preview because no owner address is configured.
    store.emails[1].id = 'notice-1';
    return result;
  });
  return { input, result };
}

test('outbox protects preview messages and retries with the original provider idempotency key', async t => {
  const { result } = setupMailbox(t);
  const requests: { key: string | null; body: string }[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    requests.push({ key: new Headers(init.headers).get('Idempotency-Key'), body: String(init.body) });
    return requests.length === 1 ? Response.json({}, { status: 429 }) : Response.json({ id: 'provider-1' });
  });

  await Promise.all([deliverReservationMail(), deliverReservationMail()]);
  assert.equal(requests.length, 1);
  assert.deepEqual(transact(store => store.emails.map(mail => mail.status)), ['preview', 'queued']);
  transact(store => { store.emails[1].delivery!.nextAttemptAt = 0; });

  await deliverReservationMail(result.id);
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(requests[0].key, 'lothuus/notice-1');
  assert.equal(JSON.parse(requests[0].body).reply_to, 'reply@example.com');
  assert.equal(transact(store => store.emails[1].delivery!.providerId), 'provider-1');
  await deliverReservationMail();
  assert.equal(requests.length, 2);
  assert.deepEqual(transact(store => store.emails.map(mail => mail.status)), ['preview', 'sent']);
});

test('address correction replaces a queued confirmation, invalidates the old link and prevents replay', async t => {
  const { input, result } = setupMailbox(t);
  const deliveries: { to: string[]; text: string }[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    deliveries.push(JSON.parse(String(init.body)));
    return Response.json({ id: 'test-id' });
  });
  const token = transact(store => {
    const r = store.reservations[0];
    command(store, { action: 'correct-contact', id: r.id, version: r.version, contact: { ...r.contact, email: 'corrected@example.com' } });
    assert.equal(store.emails.find(m => m.id === 'notice-1')?.status, 'revoked');
    assert.notEqual(hash(result.token!), r.tokenHash);
    assert.throws(() => checkout(store, input), /nieuwe privélink/);
    const token = store.requests[input.key].token;
    assert.equal(hash(token), r.tokenHash);
    return token;
  });
  assert.deepEqual(transact(store => [
    store.requests[input.key].rotated, store.requests[input.key].hash,
    store.emails.find(m => m.id === 'notice-1')?.status, store.customers[0].version,
  ]), [true, '', 'revoked', 1]);
  await deliverReservationMail();
  assert.equal(deliveries.length, 1);
  assert.deepEqual(deliveries[0].to, ['corrected@example.com']);
  assert.ok(deliveries[0].text.includes(token));
  assert.ok(!deliveries[0].text.includes(result.token!));
  const { NextRequest } = await import('next/server');
  const { POST } = await import('../../app/api/reservations/route');
  const status = (token: string) => POST(new NextRequest('http://localhost:3000/api/reservations', {
    method: 'POST', headers: { origin: 'http://localhost:3000' }, body: JSON.stringify({ operation: 'status', token }),
  }));
  assert.equal((await status(result.token!)).status, 404);
  assert.equal((await status(token)).status, 200);
  const replay = await POST(new NextRequest('http://localhost:3000/api/reservations', {
    method: 'POST', headers: { origin: 'http://localhost:3000' }, body: JSON.stringify(input),
  }));
  assert.equal(replay.status, 409);
  assert.equal((await replay.json()).rejected, true);
});

test('a provider acceptance during an address correction is recorded without leaving the old link active', async t => {
  const { result } = setupMailbox(t);
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++attempts === 1) transact(store => {
      const r = store.reservations[0];
      command(store, { action: 'correct-contact', id: r.id, version: r.version, contact: { ...r.contact, email: 'corrected@example.com' } });
    });
    return Response.json({ id: 'provider-' + attempts });
  });
  await deliverReservationMail();
  assert.equal(attempts, 2);
  transact(store => {
    assert.notEqual(hash(result.token!), store.reservations[0].tokenHash);
    assert.deepEqual(store.emails.filter(m => m.kind === 'customer').map(m => [m.to, m.status, m.delivery?.providerId]), [
      ['corrected@example.com', 'sent', 'provider-2'], ['buyer@example.com', 'sent', 'provider-1'],
    ]);
  });
});

test('payment before a corrected confirmation is sent keeps the replacement link without payment instructions', async t => {
  const { input, result } = setupMailbox(t);
  const deliveries: { to: string[]; text: string }[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    deliveries.push(JSON.parse(String(init.body)));
    return Response.json({ id: 'test-id' });
  });
  const replacement = transact(store => {
    const r = store.reservations[0];
    command(store, { action: 'prepare-payment', id: r.id, version: r.version, prices: [{ itemId: 'K001', priceCents: 5000 }] });
    command(store, { action: 'correct-contact', id: r.id, version: r.version, contact: { ...r.contact, email: 'corrected@example.com' } });
    command(store, { action: 'payment', type: 'receipt', id: r.id, version: r.version, key: randomUUID(), date: new Date().toISOString(), amountCents: 5000, note: '' });
    return store.requests[input.key].token;
  });
  await deliverReservationMail();
  assert.equal(deliveries.length, 1);
  assert.deepEqual(deliveries[0].to, ['corrected@example.com']);
  assert.ok(deliveries[0].text.includes(replacement));
  assert.ok(!deliveries[0].text.includes(result.token!));
  assert.doesNotMatch(deliveries[0].text, /IBAN|Over te schrijven/);
});

test('delayed instructions follow the current deadline and balance and stop on payment or cancellation', async t => {
  setupMailbox(t);
  const delivered: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    delivered.push(JSON.parse(String(init.body)).text);
    return Response.json({ id: 'test-id' });
  });
  transact(store => {
    const r = store.reservations[0];
    command(store, { action: 'prepare-payment', id: r.id, version: r.version, prices: [{ itemId: 'K001', priceCents: 5000 }] });
    const original = store.emails[0];
    command(store, { action: 'reservation', operation: 'extend', id: r.id, version: r.version, deadline: new Date(Date.parse(r.deadline) + 86400000).toISOString() });
    assert.equal(original.status, 'revoked');
    const extension = store.emails[0];
    assert.notEqual(original.body, extension.body);
    const payment = { action: 'payment', type: 'receipt', id: r.id, date: new Date().toISOString(), note: '' };
    command(store, { ...payment, version: r.version, key: randomUUID(), amountCents: 1500 });
    assert.equal(extension.status, 'revoked');
    assert.match(store.emails[0].body, /Over te schrijven: .*35,00/);
    command(store, { ...payment, version: r.version, key: randomUUID(), amountCents: 3500 });
    assert.ok(!store.emails.some(m => m.status === 'queued'));
    command(store, { action: 'correct-contact', id: r.id, version: r.version, contact: { ...r.contact, email: 'correct@example.com' } });
    assert.match(store.emails[0].body, /privélink/);
    assert.doesNotMatch(store.emails[0].body, /IBAN|Over te schrijven/);
    command(store, { ...payment, type: 'refund', version: r.version, key: randomUUID(), amountCents: 5000 });
    command(store, { action: 'reservation', operation: 'cancel', id: r.id, version: r.version });
  });
  await deliverReservationMail();
  assert.equal(delivered.length, 1);
  assert.match(delivered[0], /geannuleerd/);
  assert.doesNotMatch(delivered[0], /IBAN/);
});

test('a legacy resend with identical instructions supersedes an older queued copy', async t => {
  setupMailbox(t);
  transact(store => {
    const original = store.emails[1];
    store.emails.unshift({ ...structuredClone(original), id: 'legacy-resend' });
  });
  const keys: (string | null)[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    keys.push(new Headers(init.headers).get('Idempotency-Key'));
    return Response.json({ id: 'accepted' });
  });
  await deliverReservationMail();
  assert.deepEqual(keys, ['lothuus/legacy-resend']);
  assert.deepEqual(transact(s => s.emails.filter(m => m.kind === 'customer').map(m => m.status)), ['sent', 'revoked']);
});

test('delivery revalidates the next message after an earlier send and blocks stale legacy mail', async t => {
  const { input } = setupMailbox(t);
  transact(store => {
    checkout(store, { ...input, key: randomUUID(), items: [{ itemId: 'K002', expectedPrice: null, expectedVersion: 1 }] });
  });
  let delivered = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    delivered++;
    // Simulate an existing record written before queued confirmations were revoked.
    transact(store => { store.reservations[0].contact.email = 'new-address@example.com'; });
    return Response.json({ id: 'test-id' });
  });
  await deliverReservationMail();
  assert.equal(delivered, 1);
  assert.deepEqual(transact(s => s.emails.filter(m => m.kind === 'customer').map(m => m.status)), ['revoked', 'sent']);
});
