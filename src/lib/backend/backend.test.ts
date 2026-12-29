import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { transact, initialStore } from './repository';
import { adminView, catalogue, checkout, command, publicReservation, ready, reserve, reviewOverdue } from './service';
import { availability, belgianInstant, expireOrders, netPaid, paymentDeadline, type Store } from './types';
import { validIban } from './validation';
const directory = mkdtempSync(join(tmpdir(), 'lothuus-tests-'));
const photoId = randomUUID(), backPhotoId = randomUUID();
before(() => {
  process.env.LOTHUUS_DATA_DIR = directory;
  mkdirSync(join(directory, 'images'));
  for (const id of [photoId, backPhotoId]) writeFileSync(join(directory, 'images', `${id}-detail.webp`), 'test fixture');
});
after(() => { delete process.env.LOTHUUS_DATA_DIR; rmSync(directory, { recursive: true, force: true }); });
test('photo revalidation avoids storage reads but still checks owner and publication access', async () => {
  const { NextRequest } = await import('next/server');
  const { GET } = await import('../../app/api/images/[id]/route');
  const { authenticate } = await import('./local-auth');
  const id = randomUUID();
  const imagePath = join(directory, 'images', `${id}-detail.webp`);
  writeFileSync(imagePath, 'cached photo');
  process.env.ADMIN_PASSWORD = 'isolated-photo-cache-test';
  try {
    const token = authenticate('isolated-photo-cache-test');
    const get = (etag?: string, owner = true, size = 'detail') => GET(new NextRequest(`http://localhost:3000/api/images/${id}?size=${size}`, {
      headers: { ...(owner ? { cookie: `lothuus-owner=${token}` } : {}), ...(etag ? { 'If-None-Match': etag } : {}) },
    }), { params: Promise.resolve({ id }) });
    const first = await get();
    assert.equal(first.status, 200);
    assert.equal(await first.text(), 'cached photo');
    assert.equal(first.headers.get('cache-control'), 'private, no-cache');
    assert.equal(first.headers.get('vary'), 'Cookie');
    const tag = first.headers.get('etag')!;
    assert.ok(tag);
    // An absent file proves revalidation does not read photo storage again.
    rmSync(imagePath);
    const cached = await get(`"other", W/${tag}`);
    assert.equal(cached.status, 304);
    assert.equal(await cached.text(), '');
    assert.equal(cached.headers.get('etag'), tag);
    assert.equal((await get(tag, true, 'thumb')).status, 404);
    assert.equal((await get(tag, false)).status, 404);
    writeFileSync(imagePath, 'cached photo');
    transact(s => { Object.assign(s, fixture()); s.items[0].photos = [{ id, alt: 'Cache test' }]; });
    assert.equal((await get(tag, false)).status, 304);
    transact(s => { s.items[0].publication = 'draft'; });
    assert.equal((await get(tag, false)).status, 404);
    assert.equal((await get('*', false)).status, 404);
  } finally {
    delete process.env.ADMIN_PASSWORD;
    transact(s => Object.assign(s, initialStore()));
    rmSync(imagePath, { force: true });
  }
});
function fixture() {
  const s = initialStore();
  s.settings = { ...s.settings, ownerEmail: 'owner@example.com', replyTo: 'owner@example.com', beneficiary: 'Test', iban: 'BE68539007547034', terms: 'Testvoorwaarden', privacy: 'Testprivacy', reservationsEnabled: true };
  command(s, { action: 'save-item', item: { title: 'Testobject', category: 'keramiek', description: 'Een testobject', priceCents: 18500, date: '', material: '', dimensions: '', maker: '', condition: 'Test', publication: 'published', photos: [{ id: photoId, alt: 'Testfoto' }, { id: backPhotoId, alt: 'Achterkant' }] } });
  return s;
}
function payload(s: Store, email = 'customer@example.com') { return { itemId: s.items[0].id, expectedPrice: s.items[0].priceCents, expectedVersion: s.items[0].version, contact: { name: 'Test Klant', email, phone: '', channel: 'email' }, emailConfirmation: email, message: 'Een test', termsVersion: s.settings.termsVersion, accepted: true, website: '', key: randomUUID() }; }
test('IBAN checksum and complete settings gate online reservations', () => { assert.equal(validIban('BE68539007547034'), true); assert.equal(validIban('BE68539007547035'), false); assert.equal(ready(initialStore()), false); assert.equal(ready(fixture()), true); });
test('source reservations protect the imported inventory record, its price and its permanent number', async () => {
  const { checkout } = await import('./service');
  const s = fixture(), item = s.items[0];
  Object.assign(item, { sourceReference: 'K001', publication: 'draft', materialGroup: 'K', productNumber: 'K1' });
  checkout(s, { items: [{ itemId: 'K001', expectedPrice: null, expectedVersion: 1 }], contact: payload(s).contact, message: '', termsVersion: s.settings.termsVersion, accepted: true, website: '', key: randomUUID() });
  assert.equal(availability(s, item.id), 'reserved');
  assert.throws(() => command(s, { action: 'change-material', id: item.id, version: item.version, materialGroup: 'G' }), /reservering/);
  assert.throws(() => command(s, { action: 'save-item', item: { ...item, priceCents: 20000 } }), /prijs tijdens/);
  s.reservations[0].status = 'completed';
  assert.equal(availability(s, item.id), 'sold');
  assert.equal(availability(s, 'K001'), 'sold');
});
test('reservation blocks stock and creates two separate local email previews', () => { const s = fixture(); const result = reserve(s, payload(s)); assert.equal(availability(s, s.items[0].id), 'reserved'); assert.equal(s.emails.length, 2); assert.deepEqual(s.emails.map(m => m.to).sort(), ['customer@example.com', 'owner@example.com']); assert.equal(netPaid(s.reservations[0]), 0); assert.ok(s.emails.find(m => m.kind === 'customer')!.body.includes(`/reservation#${result.token}`)); assert.ok(!s.emails.find(m => m.kind === 'owner')!.body.includes(result.token!)); });
test('idempotent retry recovers original token and rejects changed payload', () => { const s = fixture(); const input = payload(s); const first = reserve(s, input); assert.deepEqual(reserve(s, input), first); assert.equal(s.reservations.length, 1); assert.equal(s.emails.length, 2); assert.throws(() => reserve(s, { ...input, message: 'changed' }), /aanvraagcode/); });
test('closing reservations also blocks the legacy single-object endpoint while preserving a confirmed retry', () => {
  const s = fixture(), input = payload(s), first = reserve(s, input);
  s.settings.requestsEnabled = false;
  assert.deepEqual(reserve(s, input), first);
  assert.throws(() => reserve(s, { ...input, key: randomUUID() }), /tijdelijk gesloten/);
});
test('complete product saves reject duplicate photos just like photo-only saves', () => {
  const s = fixture(), item = s.items[0];
  assert.throws(() => command(s, { action: 'save-item', item: { ...item, photos: [item.photos[0], item.photos[0]] } }), /foto mag maar één keer/);
});
test('extending a payment deadline cannot shorten the existing agreement', () => {
  const s = fixture(); reserve(s, payload(s)); const r = s.reservations[0], before = r.deadline;
  assert.throws(() => command(s, { action: 'reservation', id: r.id, version: r.version, operation: 'extend', deadline: new Date(Date.now() + 3600000).toISOString() }), /na de huidige/);
  assert.equal(r.deadline, before);
  const later = new Date(Date.parse(before) + 86400000).toISOString();
  command(s, { action: 'reservation', id: r.id, version: r.version, operation: 'extend', deadline: later });
  assert.equal(r.deadline, later);
});
test('a competing buyer cannot reserve the same item', () => { const s = fixture(); reserve(s, payload(s)); assert.throws(() => reserve(s, payload(s, 'other@example.com')), /gereserveerd of verkocht/); assert.equal(s.customers.length, 1); assert.equal(s.emails.length, 2); });
test('stale price, terms, mismatched email and honeypot are rejected', () => { const s = fixture(); const p = payload(s); assert.throws(() => reserve(s, { ...p, expectedPrice: 1 }), /gewijzigd/); assert.throws(() => reserve(s, { ...p, termsVersion: 'old' }), /voorwaarden/); assert.throws(() => reserve(s, { ...p, emailConfirmation: 'wrong@example.com' })); assert.throws(() => reserve(s, { ...p, website: 'spam' })); assert.equal(s.reservations.length, 0); });
test('anonymous returning contacts do not overwrite established customer information', () => { const s = fixture(); reserve(s, payload(s)); const r = s.reservations[0]; command(s, { action: 'reservation', id: r.id, version: r.version, operation: 'cancel' }); const second = payload(s); second.contact.name = 'Different name'; reserve(s, second); assert.equal(s.customers.length, 1); assert.equal(s.customers[0].name, 'Test Klant'); assert.equal(s.reservations[0].contact.name, 'Different name'); });
test('immutable reservation price and bank snapshots survive settings edits', () => { const s = fixture(); reserve(s, payload(s)); s.settings.iban = 'NEW'; s.items[0].priceCents = 1; assert.equal(s.reservations[0].priceCents, 18500); assert.equal(s.reservations[0].bank.iban, 'BE68539007547034'); });
test('partial payment prevents release; refund permits cancellation', () => { const s = fixture(); reserve(s, payload(s)); const r = s.reservations[0]; const input = { action: 'payment', id: r.id, version: r.version, key: randomUUID(), type: 'receipt', amountCents: 5000, date: new Date().toISOString(), note: '' }; command(s, input); command(s, input); assert.equal(r.payments.length, 1); assert.throws(() => command(s, { action: 'reservation', id: r.id, version: r.version, operation: 'cancel' }), /terugbetaling/); assert.throws(() => command(s, { action: 'reservation', id: r.id, version: r.version, operation: 'complete' }), /volledige betaling/); command(s, { ...input, type: 'refund', key: randomUUID(), version: r.version }); command(s, { action: 'reservation', id: r.id, version: r.version, operation: 'cancel' }); assert.equal(availability(s, r.itemId), 'available'); });
test('paid completion records purchased history and keeps stock sold', () => { const s = fixture(); reserve(s, payload(s)); const r = s.reservations[0]; command(s, { action: 'payment', id: r.id, version: r.version, key: randomUUID(), type: 'receipt', amountCents: 18500, date: new Date().toISOString(), note: '' }); command(s, { action: 'reservation', id: r.id, version: r.version, operation: 'complete' }); assert.equal(r.fulfilment, 'fulfilled'); assert.equal(availability(s, r.itemId), 'sold'); assert.throws(() => reserve(s, payload(s)), /gereserveerd of verkocht/); });
test('overdue review never releases stock and does not duplicate reminders', () => { const s = fixture(); reserve(s, payload(s)); s.reservations[0].deadline = new Date(0).toISOString(); reviewOverdue(s); reviewOverdue(s); assert.equal(availability(s, s.items[0].id), 'reserved'); assert.equal(s.emails.filter(m => m.kind === 'reminder').length, 1); });
test('public projections exclude customer and owner private records', () => { const s = fixture(); const result = reserve(s, payload(s)); const publicData = JSON.stringify(catalogue(s)); assert.ok(!publicData.includes('customer@example.com')); assert.ok(!publicData.includes(s.settings.iban)); assert.ok(!JSON.stringify(adminView(s)).includes('tokenHash')); assert.ok(!JSON.stringify(publicReservation(s.reservations[0])).includes(result.token!)); });
test('direct sales require the exact confirmed price and version and share stock exclusion', () => {
  const s = fixture(), item = s.items[0];
  command(s, { action: 'save-customer', customer: { name: 'Direct Klant', email: 'direct@example.com', phone: '', channel: 'email', notes: '' } });
  const input = { action: 'direct-sale', itemId: item.id, customerId: s.customers[0].id, key: randomUUID(), expectedPrice: item.priceCents, version: item.version };
  assert.throws(() => command(s, { ...input, version: undefined }));
  assert.throws(() => command(s, { ...input, expectedPrice: 500 }), /prijs is gewijzigd/);
  assert.throws(() => command(s, { ...input, version: item.version + 1 }), /prijs is gewijzigd/);
  assert.equal(s.reservations.length, 0);
  command(s, input); command(s, input);
  assert.equal(s.reservations.length, 1);
  assert.equal(s.reservations[0].status, 'completed');
  assert.equal(netPaid(s.reservations[0]), 18500);
  assert.throws(() => reserve(s, payload(s)), /gereserveerd of verkocht/);
});
test('database persistence and rollback cover the entire reservation and outbox', () => { transact(s => Object.assign(s, fixture())); const input = transact(s => payload(s)); assert.throws(() => transact(s => { reserve(s, input); throw new Error('simulate crash'); }), /simulate crash/); assert.equal(transact(s => s.reservations.length), 0); assert.equal(transact(s => s.emails.length), 0); transact(s => reserve(s, input)); assert.equal(transact(s => s.reservations.length), 1); });
test('separate processes racing for one work produce exactly one committed reservation', async () => {
  transact(s => Object.assign(s, fixture()));
  const one = transact(s => payload(s, 'one@example.com')); const two = transact(s => payload(s, 'two@example.com'));
  const run = (input: unknown) => new Promise<number>(resolve => {
    const code = `import { transact } from './src/lib/backend/repository.ts'; import { reserve } from './src/lib/backend/service.ts'; try { transact(s => reserve(s, JSON.parse(process.env.TEST_RESERVATION))); process.exit(0); } catch { process.exit(2); }`;
    const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: process.cwd(), env: { ...process.env, TEST_RESERVATION: JSON.stringify(input) }, stdio: 'ignore' }); child.on('exit', code => resolve(code || 0));
  });
  const results = await Promise.all([run(one), run(two)]); assert.deepEqual(results.sort(), [0, 2]); assert.equal(transact(s => s.reservations.length), 1); assert.equal(transact(s => s.emails.length), 2);
});
test('customer saves and merges protect both editing versions and preserve purchase history', () => {
  const s = fixture(); reserve(s, payload(s));
  const source = s.customers[0];
  delete source.version; // A persisted record predating customer versioning.
  const change = { action: 'save-customer', customer: { ...source, notes: 'Oorspronkelijke notitie', version: 1 } };
  command(s, change);
  assert.equal(source.version, 2);
  assert.throws(() => command(s, change), /elders gewijzigd/);
  assert.throws(() => command(s, { ...change, customer: { ...source, version: undefined } }), /elders gewijzigd/);
  command(s, { action: 'save-customer', customer: { name: 'Doel Klant', email: 'target@example.com', phone: '', channel: 'email', notes: 'Bestaande notitie' } });
  const target = s.customers[0];
  const merge = { action: 'merge-customers', sourceId: source.id, targetId: target.id, sourceVersion: 2, targetVersion: 1 };
  assert.throws(() => command(s, { ...merge, sourceVersion: 1 }), /gewijzigd/);
  assert.throws(() => command(s, { ...merge, targetVersion: 2 }), /gewijzigd/);
  command(s, merge);
  assert.equal(s.customers.length, 1);
  assert.equal(target.version, 2);
  assert.equal(s.reservations[0].customerId, target.id);
  assert.equal(s.reservations[0].contact.email, 'customer@example.com');
  assert.ok(target.notes.includes('Oorspronkelijke notitie')); assert.ok(target.notes.includes('Bestaande notitie'));
});
test('owner correction updates only reservation contact and future email previews', () => { const s = fixture(); reserve(s, payload(s)); const r = s.reservations[0]; command(s, { action: 'correct-contact', id: r.id, version: r.version, contact: { ...r.contact, email: 'corrected@example.com' } }); command(s, { action: 'reservation', id: r.id, version: r.version, operation: 'resend' }); assert.equal(s.customers[0].email, 'customer@example.com'); assert.equal(s.emails[0].to, 'corrected@example.com'); assert.ok(s.emails.some(m => m.to === 'customer@example.com')); });
test('owner updates reject stale versions and preserve paid stock on cancellation failure', () => { const s = fixture(); reserve(s, payload(s)); const r = s.reservations[0]; assert.throws(() => command(s, { action: 'reservation', id: r.id, version: r.version - 1, operation: 'cancel' }), /gewijzigd/); assert.equal(availability(s, r.itemId), 'reserved'); assert.throws(() => command(s, { action: 'save-settings', settings: s.settings, version: 0 }), /gewijzigd/); });
test('overpayment remains visible and must be refunded before final completion', () => { const s = fixture(); reserve(s, payload(s)); const r = s.reservations[0]; const entry = { action: 'payment', id: r.id, version: r.version, key: randomUUID(), type: 'receipt', amountCents: 20000, date: new Date().toISOString(), note: '' }; command(s, entry); assert.throws(() => command(s, { action: 'reservation', id: r.id, version: r.version, operation: 'complete' }), /te veel ontvangen/); command(s, { ...entry, version: r.version, key: randomUUID(), type: 'refund', amountCents: 1500 }); command(s, { action: 'reservation', id: r.id, version: r.version, operation: 'complete' }); assert.ok(r.completedAt); assert.equal(netPaid(r), r.priceCents); });
test('owner sessions reject bad passwords, tampering, malformed signatures and foreign origins', async () => { const { NextRequest } = await import('next/server'); const { authenticate, isOwner, sameOrigin } = await import('./local-auth'); process.env.ADMIN_PASSWORD = 'isolated-test-password'; try { const token = authenticate('isolated-test-password'); const request = (cookie: string, origin = 'http://localhost:3000') => new NextRequest('http://localhost:3000/api/store', { headers: { cookie: `lothuus-owner=${cookie}`, origin } }); assert.equal(isOwner(request(token)), true); assert.equal(isOwner(request(token.slice(0,-1) + (token.endsWith('a') ? 'b' : 'a'))), false); assert.equal(isOwner(request('invalid.cookie.signature')), false); assert.throws(() => authenticate('incorrect'), /wachtwoord/); assert.throws(() => sameOrigin(request(token, 'https://untrusted.example')), /website/); } finally { delete process.env.ADMIN_PASSWORD; } });

test('incomplete numbered drafts persist without replacing the supplied catalogue', () => {
  const s = initialStore();
  const item = { creationKey: randomUUID(), materialGroup: 'K', editorReady: false, priceUnset: true, title: '', category: 'keramiek', description: '', priceCents: 0, date: '', material: '', dimensions: '', maker: '', condition: '', publication: 'draft', photos: [] };
  command(s, { action: 'save-item', item });
  assert.equal(s.items[0].productNumber, 'K1');
  assert.equal(s.items[0].priceUnset, true);
  assert.equal(catalogue(s).hasInventory, false);
  command(s, { action: 'save-item', item });
  assert.equal(s.items.length, 1);
  const first = s.items[0];
  command(s, { action: 'save-item', item: { ...first, publication: 'archived' } });
  command(s, { action: 'save-item', item: { ...item, creationKey: randomUUID() } });
  assert.equal(s.items[0].productNumber, 'K2');
  command(s, { action: 'save-item', item: { ...item, creationKey: randomUUID(), materialGroup: 'G', category: 'glas' } });
  assert.equal(s.items[0].productNumber, 'G1');
});
test('material codes remain fixed and readiness is validated on the server', () => {
  const s = fixture();
  command(s, { action: 'save-item', item: { ...s.items[0], materialGroup: 'K', publication: 'draft' } });
  const item = s.items[0];
  assert.equal(item.productNumber, 'K1');
  assert.throws(() => command(s, { action: 'save-item', item: { ...item, materialGroup: 'G' } }), /vast nummer/);
  assert.throws(() => command(s, { action: 'save-item', item: { ...item, editorReady: true } }), /ontbrekende/);
  assert.throws(() => command(s, { action: 'save-item', item: { ...item, version: 0 } }), /elders gewijzigd/);
  assert.equal(item.productNumber, 'K1');
});

test('material correction keeps the old code reserved and preserves product identity', () => {
  const s = fixture();
  command(s, { action: 'save-item', item: { ...s.items[0], materialGroup: 'K', publication: 'draft' } });
  const item = s.items[0]; const id = item.id;
  command(s, { action: 'change-material', id, version: item.version, materialGroup: 'G' });
  assert.equal(item.id, id);
  assert.equal(item.productNumber, 'G1');
  assert.equal(item.category, 'glas');
  assert.deepEqual(item.previousNumbers, ['K1']);
  item.category = 'vazen';
  command(s, { action: 'change-material', id, version: item.version, materialGroup: 'K' });
  assert.equal(item.productNumber, 'K2');
  assert.equal(item.category, 'vazen');
  assert.deepEqual(item.previousNumbers, ['K1', 'G1']);
});
test('simultaneous draft creation and retries issue unique permanent product numbers', async () => {
  transact(s => Object.assign(s, initialStore(), { itemNumbers: {} }));
  const input = { action: 'save-item', item: { creationKey: randomUUID(), materialGroup: 'K', title: '', category: 'keramiek', description: '', priceCents: 0, priceUnset: true, date: '', material: '', dimensions: '', maker: '', condition: '', publication: 'draft', photos: [] } };
  const run = (payload: unknown) => new Promise<number>(resolve => {
    const code = `import { transact } from './src/lib/backend/repository.ts'; import { command } from './src/lib/backend/service.ts'; try { transact(s => command(s, JSON.parse(process.env.TEST_DRAFT))); process.exit(0); } catch { process.exit(2); }`;
    const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: process.cwd(), env: { ...process.env, TEST_DRAFT: JSON.stringify(payload) }, stdio: 'ignore' }); child.on('exit', code => resolve(code || 0));
  });
  assert.deepEqual(await Promise.all([run(input), run(input), run({ ...input, item: { ...input.item, creationKey: randomUUID() } })]), [0, 0, 0]);
  assert.deepEqual(transact(s => s.items.map(i => i.productNumber).sort()), ['K1', 'K2']);
});

test('cart checkout creates one order and keeps every reserved object in the public grid', async () => {
  const { checkout } = await import('./service');
  const s = fixture();
  command(s, { action: 'save-item', item: { ...s.items[0], id: undefined, title: 'Tweede object', priceCents: 6500 } });
  const input = { items: s.items.map(i => ({ itemId: i.id, expectedPrice: i.priceCents, expectedVersion: i.version })), contact: payload(s).contact, message: '', termsVersion: s.settings.termsVersion, accepted: true, website: '', key: randomUUID() };
  const result = checkout(s, input);
  assert.equal(s.reservations.length, 1); assert.equal(result.lines.length, 2); assert.equal(result.priceCents, 25000);
  assert.equal(s.emails.length, 2); assert.equal(s.notifications?.length, 1);
  assert.deepEqual(checkout(s, input), result); assert.equal(s.notifications?.length, 1);
  const publicItems = catalogue(s).objects;
  assert.equal(publicItems.length, 2); assert.ok(publicItems.every(i => i.availability === 'reserved'));
  const r = s.reservations[0];
  command(s, { action: 'payment', id: r.id, version: r.version, key: randomUUID(), type: 'receipt', amountCents: 25000, date: new Date().toISOString(), note: '' });
  assert.ok(catalogue(s).objects.every(i => i.availability === 'sold')); assert.equal(r.status, 'active');
  assert.equal(s.emails.length, 2, 'Katrien bevestigt de betaling per persoonlijke mail');
  command(s, { action: 'reservation', id: r.id, version: r.version, operation: 'complete' });
  assert.equal(r.fulfilment, 'fulfilled');
});
test('cart conflicts are all-or-nothing and stale prices and duplicate lines are rejected', async () => {
  const { checkout } = await import('./service');
  const s = fixture();
  command(s, { action: 'save-item', item: { ...s.items[0], id: undefined, title: 'Tweede object' } });
  const input = { items: s.items.map(i => ({ itemId: i.id, expectedPrice: i.priceCents, expectedVersion: i.version })), contact: payload(s).contact, message: '', termsVersion: s.settings.termsVersion, accepted: true, website: '', key: randomUUID() };
  assert.throws(() => checkout(s, { ...input, items: [input.items[0], input.items[0]] }), /één keer/);
  assert.throws(() => checkout(s, { ...input, items: [input.items[0], { ...input.items[1], expectedPrice: 100 }] }), /gewijzigd/);
  assert.equal(s.reservations.length, 0); assert.equal(s.customers.length, 0);
  reserve(s, payload(s));
  assert.throws(() => checkout(s, input), /gereserveerd of verkocht/);
  assert.equal(s.reservations.length, 1); assert.equal(availability(s, input.items[1].itemId), 'available');
});
test('cart deadlines free unpaid stock, keep partial payments blocked and never reclaim stock for late payments', async () => {
  const { checkout } = await import('./service'); const { expireOrders } = await import('./types');
  const s = fixture();
  const makeInput = () => ({ items: s.items.map(i => ({ itemId: i.id, expectedPrice: i.priceCents, expectedVersion: i.version })), contact: payload(s).contact, message: '', termsVersion: s.settings.termsVersion, accepted: true, website: '', key: randomUUID() });
  checkout(s, makeInput()); const old = s.reservations[0]; old.deadline = new Date(0).toISOString();
  expireOrders(s); expireOrders(s); assert.equal(old.status, 'expired'); assert.equal(availability(s, old.itemId), 'available');
  assert.equal(s.notifications?.filter(n => n.id.startsWith('expired:')).length, 1);
  checkout(s, makeInput()); const next = s.reservations[0];
  command(s, { action: 'payment', id: old.id, version: old.version, key: randomUUID(), type: 'receipt', amountCents: 18500, date: new Date().toISOString(), note: 'Late overschrijving' });
  assert.equal(old.status, 'expired'); assert.equal(availability(s, old.itemId), 'reserved');
  assert.equal(s.emails.filter(m => m.reservationId === old.id && m.kind === 'receipt').length, 0);
  command(s, { action: 'payment', id: next.id, version: next.version, key: randomUUID(), type: 'receipt', amountCents: 1000, date: new Date().toISOString(), note: '' });
  next.deadline = new Date(0).toISOString(); expireOrders(s); assert.equal(next.status, 'active'); assert.equal(availability(s, next.itemId), 'reserved');
  assert.throws(() => command(s, { action: 'reservation', id: next.id, version: next.version, operation: 'cancel' }), /terugbetaling/);
});
test('notification read and resolved states are durable and absent from public data', async () => {
  const { checkout } = await import('./service'); const s = fixture(); const i = s.items[0];
  checkout(s, { items: [{ itemId: i.id, expectedPrice: i.priceCents, expectedVersion: i.version }], contact: payload(s).contact, message: '', termsVersion: s.settings.termsVersion, accepted: true, website: '', key: randomUUID() });
  const n = s.notifications![0]; command(s, { action: 'read-notification', id: n.id }); assert.equal(n.read, true); assert.equal(n.resolved, undefined);
  command(s, { action: 'resolve-notification', id: n.id }); assert.equal(n.resolved, true);
  assert.ok(!JSON.stringify(catalogue(s)).includes('Nieuwe bestelling van'));
});
test('payment deadlines keep Belgian local time across summer and winter time changes', async () => {
  const { paymentDeadline } = await import('./types');
  assert.equal(paymentDeadline(3, Date.parse('2026-03-27T11:30:00Z')), '2026-03-30T10:30:00.000Z');
  assert.equal(paymentDeadline(3, Date.parse('2026-10-23T10:30:00Z')), '2026-10-26T11:30:00.000Z');
});
test('cart orders racing across processes claim all lines once, and rollback covers the entire basket', async () => {
  const { checkout } = await import('./service');
  const s = fixture(); command(s, { action: 'save-item', item: { ...s.items[0], id: undefined, title: 'Tweede object' } });
  transact(state => Object.assign(state, s));
  const base = { items: s.items.map(i => ({ itemId: i.id, expectedPrice: i.priceCents, expectedVersion: i.version })), contact: payload(s).contact, message: '', termsVersion: '1', accepted: true, website: '', key: randomUUID() };
  assert.throws(() => transact(state => { checkout(state, base); throw new Error('rollback basket'); }), /rollback basket/);
  assert.equal(transact(state => state.reservations.length), 0); assert.equal(transact(state => state.notifications?.length), 0);
  const run = (input: unknown) => new Promise<number>(resolve => {
    const code = `import { transact } from './src/lib/backend/repository.ts'; import { checkout } from './src/lib/backend/service.ts'; try { transact(s => checkout(s, JSON.parse(process.env.TEST_RESERVATION))); process.exit(0); } catch { process.exit(2); }`;
    const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: process.cwd(), env: { ...process.env, TEST_RESERVATION: JSON.stringify(input) }, stdio: 'ignore' }); child.on('exit', code => resolve(code || 0));
  });
  const results = await Promise.all([run(base), run({ ...base, key: randomUUID(), items: [...base.items].reverse(), contact: { ...base.contact, email: 'competitor@example.com' } })]);
  assert.deepEqual(results.sort(), [0, 2]);
  assert.equal(transact(state => state.reservations.length), 1); assert.equal(transact(state => state.emails.length), 2);
  assert.ok(transact(state => catalogue(state).objects.every(i => i.availability === 'reserved')));
});
test('private status polling and retries after closure can recover a confirmed order without placing another', async () => {
  const { NextRequest } = await import('next/server');
  const { POST } = await import('../../app/api/reservations/route');
  const s = fixture(); command(s, { action: 'save-item', item: { ...s.items[0], id: undefined, title: 'Tweede object' } });
  transact(state => Object.assign(state, s));
  const first = transact(state => reserve(state, payload(state)));
  const request = (body: unknown) => new NextRequest('http://localhost:3000/api/reservations', { method: 'POST', headers: { origin: 'http://localhost:3000', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  for (let i = 0; i < 35; i++) assert.equal((await POST(request({ operation: 'status', token: first.token }))).status, 200);
  const available = s.items[1];
  const input = { items: [{ itemId: available.id, expectedPrice: available.priceCents, expectedVersion: available.version }], contact: payload(s).contact, message: '', termsVersion: '1', accepted: true, website: '', key: randomUUID() };
  const response = await POST(request(input)); assert.equal(response.status, 200);
  assert.equal(transact(state => state.reservations.length), 2);
  const confirmed = await response.json();
  assert.ok(!JSON.stringify(confirmed).includes('customer@example.com'));
  transact(state => { state.settings.requestsEnabled = false; });
  const recovered = await POST(request(input));
  assert.equal(recovered.status, 200);
  assert.equal((await recovered.json()).token, confirmed.token);
  const closed = await POST(request({ ...input, key: randomUUID() }));
  assert.equal(closed.status, 409);
  assert.equal((await closed.json()).rejected, true);
  assert.equal(transact(state => state.reservations.length), 2);
});

test('real photo collection can be reserved with an email before prices, bank details or email sending are configured', async () => {
  const { checkout } = await import('./service'); const s = initialStore();
  const input = { items: [{ itemId: 'H031', expectedPrice: null, expectedVersion: 1 }], contact: { name: 'Aanvrager', email: 'CUSTOMER@example.com', phone: '', channel: 'email' }, message: '', termsVersion: '1', accepted: true, website: '', key: randomUUID() };
  assert.throws(() => checkout(s, { ...input, contact: { ...input.contact, email: '' } }));
  assert.equal(s.reservations.length, 0);
  const result = checkout(s, input); assert.equal(result.pricePending, true); assert.equal(result.paymentPending, true);
  assert.equal(s.reservations[0].contact.email, 'customer@example.com'); assert.equal(s.customers[0].email, 'customer@example.com');
  assert.equal(availability(s, 'H031'), 'reserved'); assert.equal(result.bank.iban, '');
  assert.ok(catalogue(s).objects.some(o => o.id === 'H031' && o.availability === 'reserved'));
  assert.ok(s.emails.every(e => e.status === 'preview' && !e.body.includes('€ 0,00')));
  assert.deepEqual(checkout(s, input), result); assert.equal(s.reservations.length, 1);
  assert.throws(() => checkout(s, { ...input, key: randomUUID() }), /gereserveerd of verkocht/);
  assert.throws(() => checkout(s, { ...input, key: randomUUID(), items: [{ itemId: 'H999', expectedPrice: null, expectedVersion: 1 }] }), /niet meer beschikbaar/);
});
test('unknown prices cannot be marked paid; owner prepares an actual bank agreement before payment and pickup', async () => {
  const { checkout } = await import('./service'); const s = initialStore();
  checkout(s, { items: [{ itemId: 'H031', expectedPrice: null, expectedVersion: 1 }, { itemId: 'K001', expectedPrice: null, expectedVersion: 1 }], contact: { name: 'Aanvrager', email: 'customer@example.com', phone: '', channel: 'email' }, message: '', termsVersion: '1', accepted: true, website: '', key: randomUUID() });
  const r = s.reservations[0];
  assert.throws(() => command(s, { action: 'payment', id: r.id, version: r.version, key: randomUUID(), type: 'receipt', amountCents: 100, date: new Date().toISOString(), note: '' }), /prijs en betaalafspraak/);
  assert.throws(() => command(s, { action: 'reservation', id: r.id, version: r.version, operation: 'complete' }), /prijs en volledige betaling/);
  assert.throws(() => command(s, { action: 'reservation', id: r.id, version: r.version, operation: 'pickup' }), /prijs en volledige betaling/);
  const prepare = () => ({ action: 'prepare-payment', id: r.id, version: r.version, prices: [{ itemId: 'H031', priceCents: 12500 }, { itemId: 'K001', priceCents: 4500 }] });
  assert.throws(() => command(s, prepare()), /rekeningnummer/); assert.equal(r.paymentPending, true);
  const originalPickup = s.settings.pickup;
  command(s, { action: 'save-settings', version: s.settingsVersion, settings: {
    ...s.settings, iban: 'BE68539007547034', beneficiary: 'Test', deadlineDays: 15, pickup: 'Nieuwe afspraak',
  } });
  assert.throws(() => command(s, { ...prepare(), prices: [{ itemId: 'H031', priceCents: 12500 }, { itemId: 'H031', priceCents: 4500 }] }), /elk object/);
  command(s, prepare()); assert.equal(r.priceCents, 17000); assert.equal(r.pricePending, false); assert.equal(r.paymentPending, false);
  assert.equal(r.bank.instructions, originalPickup);
  assert.ok(Math.abs(Date.parse(r.deadline) - Date.parse(paymentDeadline(3))) < 5000);
  assert.equal(publicReservation(r).bank.iban, 'BE68539007547034'); assert.ok(s.emails[0].body.includes('BE68539007547034'));
  assert.ok(s.emails.every(m => m.status === 'preview'));
  command(s, { action: 'payment', id: r.id, version: r.version, key: randomUUID(), type: 'receipt', amountCents: 17000, date: new Date().toISOString(), note: '' });
  assert.equal(availability(s, 'H031'), 'sold'); assert.equal(availability(s, 'K001'), 'sold');
  assert.ok(catalogue(s).objects.some(o => o.id === 'H031' && o.availability === 'sold'));
});
test('unconfigured bank details do not block reserving a priced object; explicit owner closure still blocks requests', async () => {
  const { checkout } = await import('./service'); const s = fixture(); s.settings.iban = ''; s.settings.reservationsEnabled = false;
  const i = s.items[0]; const input = { items: [{ itemId: i.id, expectedPrice: i.priceCents, expectedVersion: i.version }], contact: payload(s).contact, message: '', termsVersion: '1', accepted: true, website: '', key: randomUUID() };
  s.settings.requestsEnabled = false; assert.throws(() => checkout(s, input), /tijdelijk gesloten/);
  s.settings.requestsEnabled = true; const result = checkout(s, input);
  assert.equal(result.pricePending, false); assert.equal(result.paymentPending, true); assert.equal(result.priceCents, i.priceCents);
  assert.equal(availability(s, i.id), 'reserved');
});
test('reserving a mixed selection never partly claims source objects when another source is already reserved', async () => {
  const { checkout } = await import('./service'); const s = initialStore();
  const base = { items: [{ itemId: 'H031', expectedPrice: null, expectedVersion: 1 }], contact: { name: 'Aanvrager', email: 'customer@example.com', phone: '', channel: 'email' }, message: '', termsVersion: '1', accepted: true, website: '', key: randomUUID() };
  checkout(s, base);
  assert.throws(() => checkout(s, { ...base, key: randomUUID(), items: [{ itemId:'K001', expectedPrice:null, expectedVersion:1 }, ...base.items] }), /gereserveerd of verkocht/);
  assert.equal(availability(s, 'K001'), 'available'); assert.equal(s.reservations.length, 1);
  assert.equal(s.notifications?.length, 1); assert.equal(s.emails.length, 2);
  s.reservations[0].deadline = new Date(0).toISOString();
  const { expireOrders } = await import('./types'); expireOrders(s);
  assert.equal(availability(s,'H031'),'available');
  assert.equal(s.reservations[0].status,'expired');
});


test('photo order persists on an incomplete draft without changing its other fields', () => {
  const s = initialStore();
  const photos = [{ id: randomUUID(), alt: 'Eerste' }, { id: randomUUID(), alt: 'Tweede' }, { id: randomUUID(), alt: 'Derde' }];
  command(s, { action: 'save-item', item: { title: '', category: 'keramiek', description: '', priceCents: 0, priceUnset: true, date: '', material: '', dimensions: '', maker: '', condition: '', publication: 'draft', photos } });
  const before = structuredClone(s.items[0]);
  command(s, { action: 'save-item-photos', id: before.id, version: before.version, photos: [photos[2], photos[0], photos[1]] });
  const after = s.items[0];
  assert.deepEqual(after.photos.map(p => p.id), [photos[2].id, photos[0].id, photos[1].id]);
  assert.equal(after.version, before.version + 1);
  const { photos: ignoredPhotos, version: ignoredVersion, updatedAt: ignoredDate, ...unchanged } = after;
  const { photos: oldPhotos, version: oldVersion, updatedAt: oldDate, ...original } = before;
  assert.deepEqual(unchanged, original);
});

test('photo updates reject stale writers, duplicate photos and unknown items', () => {
  const s = fixture(), item = s.items[0];
  const request = { action: 'save-item-photos', id: item.id, version: item.version, photos: item.photos };
  command(s, request);
  assert.throws(() => command(s, request), /elders gewijzigd/);
  assert.throws(() => command(s, { ...request, version: item.version, photos: [item.photos[0], item.photos[0]] }), /één keer/);
  assert.throws(() => command(s, { ...request, id: randomUUID() }), /niet gevonden/);
  assert.throws(() => command(s, { ...request, version: item.version, photos: [] }), /minstens 2/);
});

test('photo ordering is persisted across database reloads before completing a draft', () => {
  const otherPhotoId = randomUUID();
  writeFileSync(join(directory, 'images', `${otherPhotoId}-detail.webp`), 'test fixture');
  const created = transact(s => {
    command(s, { action: 'save-item', item: { title: '', materialGroup: 'K', category: 'keramiek', description: '', priceCents: 0, priceUnset: true, date: '', material: '', dimensions: '', maker: '', condition: '', publication: 'draft', photos: [{ id: photoId, alt: 'Eerste' }, { id: otherPhotoId, alt: 'Hoofdfoto' }] } });
    return structuredClone(s.items[0]);
  });
  transact(s => command(s, { action: 'save-item-photos', id: created.id, version: created.version, photos: [...created.photos].reverse() }));
  const reloaded = transact(s => s.items.find(item => item.id === created.id)!);
  assert.equal(reloaded.photos[0].id, otherPhotoId);
  assert.equal(reloaded.title, '');
  assert.equal(reloaded.description, '');
  assert.equal(reloaded.priceUnset, true);
  assert.equal(reloaded.publication, 'draft');
});


test('public source catalogue follows the saved photo order without publishing draft fields', async () => {
  const { objects: sources } = await import('../collection');
  const source = sources.find(item => item.id === 'K003')!;
  const s = initialStore();
  const importedPhotos = source.photos!.map((photo, index) => ({ id: randomUUID(), alt: `Privébeschrijving ${index}` }));
  command(s, { action: 'save-item', item: { title: 'Privétitel', category: 'keramiek', description: 'Privéconcepttekst', priceCents: 12345, date: '', material: '', dimensions: '', maker: '', condition: '', publication: 'draft', photos: importedPhotos } });
  const item = s.items[0];
  item.sourceReference = source.id;
  item.sourcePhotos = [...importedPhotos];
  command(s, { action: 'save-item-photos', id: item.id, version: item.version, photos: [importedPhotos[1], importedPhotos[2], importedPhotos[0], importedPhotos[3]] });
  const projection = catalogue(s).objects.find(item => item.id === source.id)!;
  assert.equal(projection.image, source.photos![1].src);
  assert.deepEqual(projection.photos!.map(photo => photo.id), [source.photos![1].id, source.photos![2].id, source.photos![0].id, source.photos![3].id]);
  assert.equal(projection.version, 1, 'source reservation versions remain compatible');
  assert.equal(projection.title, source.title);
  assert.equal(projection.description, source.description);
  assert.equal(projection.priceCents, undefined);
  assert.ok(!JSON.stringify(projection).includes('Privé'));
  assert.equal(s.items[0].publication, 'draft');
  const result = checkout(s, { ...payload(s), items: [{ itemId: source.id, expectedPrice: null, expectedVersion: 1 }] });
  assert.equal(result.lines[0].image, projection.image);
});

test('private uploads in an imported draft are never exposed through the public source catalogue', async () => {
  const { objects: sources } = await import('../collection');
  const source = sources.find(item => item.id === 'K003')!;
  const s = fixture();
  const item = s.items[0];
  item.publication = 'draft';
  item.sourceReference = source.id;
  item.sourcePhotos = source.photos!.map((photo, index) => ({ id: randomUUID(), alt: `Import ${index}` }));
  const privatePhoto = { id: randomUUID(), alt: 'Geheime nieuwe foto' };
  item.photos = [privatePhoto, item.sourcePhotos[2], item.sourcePhotos[0]];
  const projection = catalogue(s).objects.find(item => item.id === source.id)!;
  assert.equal(projection.image, source.photos![2].src);
  assert.deepEqual(projection.photos!.map(photo => photo.id), [source.photos![2].id, source.photos![0].id]);
  assert.ok(!JSON.stringify(projection).includes(privatePhoto.id));
  assert.ok(!JSON.stringify(projection).includes(privatePhoto.alt));
});


test('publishing an imported product replaces only its source entry and keeps the rest of the collection', async () => {
  const { objects: sources } = await import('../collection');
  const s = initialStore();
  const photos = [{ id: randomUUID(), alt: 'Hoofdfoto' }, { id: randomUUID(), alt: 'Detail' }];
  const fields = { materialGroup: 'K', title: 'Katriens ingevulde titel', category: 'keramiek', description: 'Katriens bewaarde beschrijving', priceCents: 8500, priceUnset: false, date: 'Jaren 70', material: 'Keramiek', dimensions: '28 cm', maker: '', condition: 'Goede staat', publication: 'draft', editorReady: true, photos };
  command(s, { action: 'save-item', item: fields });
  const item = s.items[0];item.sourceReference = 'K001';item.sourcePhotos = photos;
  const before = catalogue(s);
  assert.equal(before.objects.length, sources.length);
  assert.equal(before.objects.find(o => o.id === 'K001')!.title, sources.find(o => o.id === 'K001')!.title);
  command(s, { action: 'save-item', item: { ...item, publication: 'published' } });
  const published = catalogue(s);
  assert.equal(published.objects.length, sources.length);
  assert.equal(published.objects.filter(o => o.id === 'K001').length, 0);
  const visible = published.objects.find(o => o.id === item.id)!;
  assert.equal(visible.title, fields.title);assert.equal(visible.description, fields.description);assert.equal(visible.priceCents, 8500);
  assert.ok(published.objects.some(o => o.id === 'K002'));
  command(s, { action: 'save-item', item: { ...item, publication: 'draft' } });
  assert.equal(catalogue(s).objects.length, sources.length);
  assert.ok(!JSON.stringify(catalogue(s)).includes(fields.description));
  assert.equal(item.description, fields.description);
});

test('imported stock keeps source reservations blocked after publication', async () => {
  const { checkout } = await import('./service');
  const s = initialStore();
  const input = { items: [{ itemId: 'K001', expectedPrice: null, expectedVersion: 1 }], contact: { name: 'Test Klant', email: 'publication-test@example.com', phone: '', channel: 'email' }, emailConfirmation: 'publication-test@example.com', message: '', termsVersion: '1', accepted: true, website: '', key: randomUUID() };
  checkout(s, input);
  command(s, { action: 'save-item', item: { materialGroup: 'K', title: 'Vaasje', category: 'keramiek', description: 'Beschrijving', priceCents: 8500, date: '1970', material: 'Keramiek', dimensions: '28 cm', maker: '', condition: 'Goed', publication: 'published', photos: [{ id: photoId, alt: 'Een' }, { id: randomUUID(), alt: 'Twee' }] } });
  const item=s.items[0];item.sourceReference='K001';
  assert.equal(catalogue(s).objects.find(o=>o.id===item.id)!.availability, 'reserved');
  assert.throws(()=>checkout(s,{...input,key:randomUUID(),items:[{itemId:item.id,expectedPrice:8500,expectedVersion:item.version}]}),/gereserveerd|verkocht/);
  assert.throws(()=>checkout(s,{...input,key:randomUUID()}),/gewijzigd/);
});

test('I/P/T source objects remain orderable and retain their reservation identity after publishing', async () => {
  const { objects } = await import('../collection'); const { checkout } = await import('./service');
  for (const prefix of ['I','P','T'] as const) {
    const source = objects.find(o => o.id === `${prefix}001`)!; assert(source);
    const s=initialStore();
    command(s,{action:'save-item',item:{materialGroup:prefix,title:'Ingevulde fiche',category:source.category,description:'Beschrijving',priceCents:8500,priceUnset:false,date:'Jaren 70',material:source.material,dimensions:'28 cm',maker:'',condition:'Goed',publication:'draft',photos:source.photos!.map(p=>({id:p.id,alt:p.alt}))}});
    const item=s.items[0];item.sourceReference=source.id;item.sourcePhotos=item.photos;
    const visible=catalogue(s).objects.find(o=>o.id===source.id)!;assert(visible);
    assert.equal(visible.category,source.category);assert.match(visible.image,/size=grid$/);
    assert.equal(visible.priceCents,undefined);
    const input={items:[{itemId:source.id,expectedPrice:null,expectedVersion:1}],contact:{name:'Test Klant',email:`${prefix.toLowerCase()}@example.test`,phone:'',channel:'email'},message:'',termsVersion:'1',accepted:true,website:'',key:randomUUID()};
    checkout(s,input);assert.equal(availability(s,item.id),'reserved');
    command(s,{action:'save-item',item:{...item,publication:'published'}});
    const published=catalogue(s).objects;assert.equal(published.filter(o=>o.id===source.id||o.id===item.id).length,1);
    assert.equal(published.find(o=>o.id===item.id)!.availability,'reserved');
    assert.throws(()=>checkout(s,{...input,key:randomUUID(),items:[{itemId:item.id,expectedPrice:8500,expectedVersion:item.version}]}),/gereserveerd|verkocht/);
  }
});

test('checkout lists the products in both mails and leaves payment confirmation to Katrien', async () => {
  const { checkout } = await import('./service');
  const { pickupDeadline } = await import('./types');
  const s = fixture();
  command(s, { action: 'save-item', item: { ...s.items[0], id: undefined, title: 'Tweede object' } });
  const result = checkout(s, { ...payload(s), items: s.items.map(item => ({
    itemId: item.id, expectedPrice: item.priceCents, expectedVersion: item.version,
  })) });
  const [reservation] = s.reservations;
  const customer = s.emails.find(mail => mail.kind === 'customer')!;
  const owner = s.emails.find(mail => mail.kind === 'owner')!;
  assert.equal(s.emails.length, 2);
  assert.match(customer.body, /IBAN:/);
  assert.match(customer.body, /maximaal drie maanden/);
  assert.ok(customer.body.includes(result.token!));
  assert.ok(customer.body.includes('Tweede object') && owner.body.includes('Tweede object'));
  assert.ok(owner.body.includes(reservation.contact.email) && owner.body.includes(reservation.contact.name));
  assert.ok(!owner.body.includes(result.token!));

  const date = '2026-01-31T12:00:00.000Z';
  reservation.deadline = new Date(Date.now() + 2 * 86400000).toISOString();
  command(s, { action: 'payment', type: 'receipt', id: reservation.id, version: reservation.version,
    key: randomUUID(), amountCents: reservation.priceCents, date, note: '' });
  assert.equal(s.emails.length, 2);
  assert.equal(pickupDeadline(reservation), '2026-04-30');
  assert.equal(publicReservation(reservation).pickupDeadline, '2026-04-30');
});

test('Katrien can register a timely bank transfer after the cart hold has expired when stock is still free', async () => {
  const { checkout } = await import('./service');
  const s = fixture();
  const [item] = s.items;
  const result = checkout(s, { ...payload(s), items: [{
    itemId: item.id, expectedPrice: item.priceCents, expectedVersion: item.version,
  }] });
  const [reservation] = s.reservations;
  reservation.deadline = new Date(Date.now() - 86400000).toISOString();
  expireOrders(s);
  assert.equal(reservation.status, 'expired');
  assert.equal(availability(s, item.id), 'available');
  command(s, { action: 'payment', type: 'receipt', id: reservation.id, version: reservation.version,
    key: randomUUID(), amountCents: reservation.priceCents, date: reservation.deadline, note: '' });
  assert.equal(reservation.status, 'active');
  assert.equal(availability(s, item.id), 'sold');
  assert.equal(reservation.reference, result.reference);
  assert.equal(s.emails.length, 2);
});

test('Belgian bank times reject nonexistent dates and ambiguous hours and respect the exact deadline', () => {
  assert.equal(belgianInstant('2026-03-29', '02:30'), null);
  assert.equal(belgianInstant('2026-10-25', '02:30'), null);
  assert.equal(belgianInstant('2026-02-29', '09:30'), null);
  assert.equal(belgianInstant('2026-07-01', '09:15'), '2026-07-01T07:15:00.000Z');
  assert.equal(belgianInstant('2026-01-01', '09:15:45'), '2026-01-01T08:15:45.000Z');
  assert.equal(paymentDeadline(1, Date.parse('2026-03-28T01:30:00Z')), '2026-03-29T01:30:00.000Z');
  assert.equal(paymentDeadline(1, Date.parse('2026-10-24T00:30:00Z')), '2026-10-25T01:30:00.000Z');
  for (const [time, expected] of [['09:59:59', 'active'], ['10:00:00', 'active'], ['10:00:01', 'expired']]) {
    const s = fixture();
    checkout(s, { ...payload(s), items: [{ itemId: s.items[0].id, expectedPrice: 18500, expectedVersion: 1 }] });
    const r = s.reservations[0];
    r.deadline = belgianInstant('2025-03-15', '10:00')!;
    expireOrders(s);
    const payment = { action: 'payment', type: 'receipt', id: r.id, version: r.version, key: randomUUID(), amountCents: 18500, note: '' };
    assert.throws(() => command(s, { ...payment, date: new Date(Date.now() + 60000).toISOString() }), /toekomst/);
    assert.throws(() => command(s, { ...payment, date: belgianInstant('2025-03-15', '00:00'), dateOnly: true }), /tijdstip/);
    command(s, { ...payment, date: belgianInstant('2025-03-15', time) });
    assert.equal(r.status, expected);
  }
});

test('checkout rejects a superseded pickup agreement while confirmed reservations keep their snapshot', () => {
  const s = fixture(), original = payload(s);
  const first = reserve(s, original);
  const pickup = s.settings.pickup;
  for (const update of [{ pickup: 'Nieuwe afspraak' }, { deadlineDays: 7 }, { terms: 'Andere afspraken' }, { privacy: 'Nieuwe informatie' }]) {
    const termsVersion = s.settings.termsVersion;
    command(s, { action: 'save-settings', version: s.settingsVersion, settings: { ...s.settings, ...update } });
    assert.notEqual(s.settings.termsVersion, termsVersion);
    assert.throws(() => checkout(s, { ...payload(s), termsVersion, items: [{ itemId: s.items[0].id, expectedPrice: 18500, expectedVersion: 1 }] }), /voorwaarden/);
  }
  assert.deepEqual(reserve(s, original), first);
  assert.equal(s.reservations[0].bank.instructions, pickup);
});

test('a photo-only save cannot remove the second photo of a published object', () => {
  const s = fixture(), item = s.items[0];
  item.materialGroup = 'K';
  const one = item.photos.slice(0, 1);
  assert.throws(() => command(s, { action: 'save-item-photos', id: item.id, version: item.version, photos: one }), /minstens 2/);
  assert.throws(() => command(s, { action: 'save-item', item: { ...item, photos: one } }), /minstens 2/);
  assert.equal(item.photos.length, 2);
  assert.equal(item.version, 1);
});

test('product saves can return only the changed item and still enforce versions and creation retries', async () => {
  const { NextRequest } = await import('next/server');
  const { POST } = await import('../../app/api/store/route');
  const { authenticate } = await import('./local-auth');
  process.env.ADMIN_PASSWORD = 'isolated-item-test';
  try {
    transact(s => Object.assign(s, initialStore(), { itemNumbers: {} }));
    const cookie = `lothuus-owner=${authenticate('isolated-item-test')}`;
    const save = (payload: unknown, compact = true) => POST(new NextRequest('http://localhost:3000/api/store', {
      method: 'POST', headers: { origin: 'http://localhost:3000', cookie, ...(compact && { 'X-Return-Item': '1' }) }, body: JSON.stringify(payload),
    }));
    const create = { action: 'save-item', item: { ...fixture().items[0], id: undefined, creationKey: randomUUID(), publication: 'draft', materialGroup: 'K' } };
    const initial = await (await save(create)).json();
    assert.deepEqual(Object.keys(initial), ['item']);
    assert.equal(initial.item.productNumber, 'K1');
    assert.deepEqual(await (await save(create)).json(), initial);
    const photoSave = { action: 'save-item-photos', id: initial.item.id, version: 1, photos: initial.item.photos };
    const photos = await (await save(photoSave)).json();
    assert.equal(photos.item.version, 2);
    assert.equal((await save(photoSave)).status, 409);
    const changed = await (await save({ action: 'change-material', id: initial.item.id, version: 2, materialGroup: 'G' })).json();
    assert.equal(changed.item.category, 'glas');
    const full = await (await save({ action: 'save-item', item: changed.item }, false)).json();
    assert.equal(full.items[0].version, 4);
    assert.deepEqual(full.customers, []);
  } finally { delete process.env.ADMIN_PASSWORD; }
});
