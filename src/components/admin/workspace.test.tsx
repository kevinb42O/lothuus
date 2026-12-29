import test from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { randomUUID } from 'node:crypto';
import { setupDom, settle, button } from '../../test/dom';
import { invalidateStoreCache } from '../../lib/admin-client';
import { initialStore } from '../../lib/backend/repository';
import { adminView, command, safeError } from '../../lib/backend/service';

async function workspace(t: test.TestContext) {
  const ui = setupDom();
  ui.dom.window.scrollTo = () => {};
  const {createRoot} = await import('react-dom/client');
  const {Admin} = await import('./admin');
  const root = createRoot(ui.container);
  const oldFetch = globalThis.fetch;
  const store = initialStore();
  const customer = { id: randomUUID(), version: 1, name: 'Klant Een', email: 'een@example.test', phone: '', channel: 'email' as const, notes: '', createdAt: new Date().toISOString() };
  store.customers.push(customer);
  const item = { id: randomUUID(), title: 'Proefvaas', category: 'keramiek' as const, description: '', priceCents: 3800, date: '', material: '', dimensions: '', maker: '', condition: '', publication: 'draft' as const, materialGroup: 'K' as const, productNumber: 'K1', photos: [], version: 1, createdAt: new Date().toISOString() };
  store.items.push(item);
  const requests: Record<string, unknown>[] = [];
  let expired = false;
  invalidateStoreCache();
  globalThis.fetch = async (url, opts) => {
    if (url === '/api/admin/usage') return Response.json({});
    if (url === '/api/updates') return Response.json({updates: []});
    if (url === '/api/session') {
      if (opts?.method === 'POST') expired = false;
      return Response.json({ authenticated: true, configured: true, local: false, email: 'owner@example.test' });
    }
    if (String(url).startsWith('/api/admin/hosting')) return Response.json({count: 1, limit: 200, plan: 'basis'});
    assert.equal(url, '/api/store');
    if (expired) return Response.json({error: 'Log opnieuw in.'}, { status: 401 });
    if (opts?.method === 'POST') {
      const body = JSON.parse(String(opts.body));
      requests.push(body);
      try { command(store, body); } catch (e) {
        const error = safeError(e);
        return Response.json({error: error.message}, {status: error.status});
      }
    }
    return Response.json(adminView(store));
  };
  t.after(async () => {
    await act(async () => root.unmount());
    globalThis.fetch = oldFetch;
    invalidateStoreCache();
    ui.cleanup();
  });
  const click = async (label: string) => act(async () => { button(ui.container, label).click(); await settle(); });
  const input = (name: string) => ui.container.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
  const type = async (el: HTMLInputElement | HTMLSelectElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new ui.dom.window.Event(el.tagName === 'SELECT' ? 'change' : 'input', {bubbles: true}));
  });
  return { ...ui, click, input, type, store, customer, item, requests,
    expire: () => { expired = true; },
    start: async () => act(async () => { root.render(<Admin/>); await settle(); await settle(); }),
  };
}

test('reapplying a stale settings change preserves unrelated newer settings, including unchecked fields', async t => {
  const ui = await workspace(t);
  await ui.start();
  await ui.click('Instellingen');
  await ui.type(ui.input('businessName'), 'Mijn atelier');
  ui.store.settings = { ...ui.store.settings, deadlineDays: 5, requestsEnabled: false, pickup: 'Nieuwe afspraak', ownerEmail: 'nieuw@example.test', termsVersion: '2' };
  ui.store.settingsVersion++;
  await ui.click('Instellingen opslaan');
  assert.match(ui.container.textContent!, /Deze gegevens zijn intussen gewijzigd/);
  assert.equal(ui.requests[0].version, 1);
  await ui.click('Mijn wijzigingen opnieuw toepassen');
  assert.equal(ui.input('businessName').value, 'Mijn atelier');
  assert.equal(ui.input('deadlineDays').value, '5');
  assert.equal(ui.input('requestsEnabled').checked, false);
  await ui.click('Instellingen opslaan');
  assert.equal(ui.store.settings.businessName, 'Mijn atelier');
  assert.equal(ui.store.settings.pickup, 'Nieuwe afspraak');
  assert.equal(ui.store.settings.ownerEmail, 'nieuw@example.test');
  assert.equal(ui.store.settings.deadlineDays, 5);
  assert.equal(ui.store.settings.requestsEnabled, false);
});

test('customer edits survive a failed navigation and conflict. Choosing latest discards the old draft', async t => {
  const ui = await workspace(t);
  await ui.start();
  await ui.click('Verkoop'); await ui.click('Klanten'); await ui.click('Klant bekijken');
  await ui.type(ui.input('name'), 'Eigen naam');
  let prompts = 0;
  ui.dom.window.confirm = () => { prompts++; return false; };
  await ui.click('Terug naar klanten');
  assert.equal(prompts, 1);
  assert.equal(ui.input('name').value, 'Eigen naam');
  ui.customer.name = 'Andere naam'; ui.customer.version++;
  await ui.click('Klant opslaan');
  const conflict = ui.container.querySelector('.a-version-conflict')!;
  assert.match(conflict.textContent!, /Andere naam/);
  assert.match(conflict.textContent!, /Eigen naam/);
  await ui.click('Nieuwste versie gebruiken');
  assert.equal(ui.input('name').value, 'Andere naam');
  await ui.click('Terug naar klanten');
  assert.equal(prompts, 1);
  await ui.type(ui.container.querySelector<HTMLInputElement>('input[type=search]')!, 'Onbekend');
  assert.match(ui.container.textContent!, /Geen klanten gevonden/);
  assert.ok(button(ui.container, 'Exporteren (0)').disabled);
});

test('a customer merged elsewhere keeps draft notes available without offering another stale save', async t => {
  const ui = await workspace(t);
  await ui.start();
  await ui.click('Verkoop'); await ui.click('Klanten'); await ui.click('Klant bekijken');
  await ui.type(ui.input('notes'), 'Nog over te nemen');
  ui.store.customers = [];
  await ui.click('Klant opslaan');
  assert.match(ui.container.textContent!, /elders samengevoegd/);
  assert.equal(ui.input('notes').value, 'Nog over te nemen');
  assert.equal(button(ui.container, 'Klant opslaan').disabled, true);
  assert.equal(ui.container.querySelector('[aria-label="Samenvoegen met klant"]'), null);
});

test('accepting a newer product after a conflict also refreshes the inventory price', async t => {
  const ui = await workspace(t);
  await ui.start(); await ui.click('Proefvaas');
  await ui.type(ui.container.querySelector<HTMLInputElement>('#product-title')!, 'Mijn vaas');
  ui.item.priceCents = 5100; ui.item.version++;
  await act(async () => {
    ui.container.querySelector('form.pe-form')!.dispatchEvent(new ui.dom.window.Event('submit', {bubbles:true, cancelable:true}));
    await settle();
  });
  await ui.click('Opgeslagen versie gebruiken');
  await ui.click('Terug naar producten'); await ui.click('Proefvaas');
  assert.equal(ui.container.querySelector<HTMLInputElement>('#product-price')!.value, '51,00');
});

test('a session expiring on the first store fetch can be renewed without a page reload', async t => {
  const ui = await workspace(t);
  ui.expire();
  await ui.start();
  assert.ok(ui.container.querySelector('dialog[open]'));
  await ui.type(ui.input('password'), 'test');
  await ui.click('Opnieuw inloggen');
  assert.equal(ui.container.querySelector('dialog'), null);
  assert.match(ui.container.textContent!, /Proefvaas/);
});

test('session renewal leaves input mounted without automatically submitting the mutation', async t => {
  const ui = await workspace(t);
  await ui.start(); await ui.click('Instellingen');
  await ui.type(ui.input('businessName'), 'Nog in te dienen');
  ui.expire();
  await ui.click('Instellingen opslaan');
  assert.ok(ui.container.querySelector('dialog[open]'));
  await ui.type(ui.input('password'), 'test');
  await ui.click('Opnieuw inloggen');
  assert.equal(ui.container.querySelector('dialog'), null);
  assert.equal(ui.input('businessName').value, 'Nog in te dienen');
  assert.equal(ui.requests.length, 0);
  await ui.click('Instellingen opslaan');
  assert.equal(ui.store.settings.businessName, 'Nog in te dienen');
});

test('returning to inventory keeps query, material, sort, status, view and focus', async t => {
  const ui = await workspace(t);
  await ui.start(); await ui.click('Producten'); await ui.click('Concepten');
  await ui.type(ui.container.querySelector<HTMLInputElement>('input[type=search]')!, 'Proef');
  const select = (label: string) => ui.container.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!;
  await ui.type(select('Filter op materiaal'), 'K'); await ui.type(select('Sorteer producten'), 'number');
  await act(async () => { ui.container.querySelector<HTMLButtonElement>('[aria-label="Lijstweergave"]')!.click(); });
  await ui.click('Proefvaas');
  await act(async () => { ui.container.querySelector<HTMLButtonElement>('.pe-topbar .a-back')!.click(); await settle(); });
  assert.equal(ui.container.querySelector<HTMLInputElement>('input[type=search]')!.value, 'Proef');
  assert.equal(select('Filter op materiaal').value, 'K');
  assert.equal(select('Sorteer producten').value, 'number');
  assert.equal(button(ui.container, 'Concepten').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.dom.window.document.activeElement, ui.container.querySelector('.inv-table .a-object-cell'));
});

test('direct sale confirms customer, product and price and refuses a revised price', async t => {
  const ui = await workspace(t);
  await ui.start(); await ui.click('Proefvaas');
  await ui.type(ui.container.querySelector<HTMLSelectElement>('#direct-sale-customer')!, ui.customer.id);
  ui.item.priceCents = 5100; ui.item.version++;
  let confirmation = '';
  ui.dom.window.confirm = text => { confirmation = String(text); return true; };
  await ui.click('Verkoop registreren');
  assert.match(confirmation, /38.*Klant Een.*K1.*Proefvaas/);
  assert.equal(ui.requests[0].expectedPrice, 3800);
  assert.equal(ui.requests[0].version, 1);
  assert.equal(ui.store.reservations.length, 0);
});

test('payment on the Belgian deadline day requires the bank time and registers the exact instant', async t => {
  const ui = await workspace(t);
  ui.store.reservations.push({
    source: 'web', itemId: ui.item.id, customerId: ui.customer.id, contact: ui.customer, id: randomUUID(), reference: 'LT-001',
    title: ui.item.title, image: '', priceCents: 3800, status: 'active', fulfilment: 'not_arranged', message: '',
    createdAt: '2025-01-01T10:00:00Z', deadline: '2025-01-04T09:00:00Z', bank: { beneficiary: '', iban: '', instructions: '' },
    tokenHash: '', payments: [], events: [], termsVersion: '1', reminded: false, version: 1,
  });
  await ui.start(); await ui.click('Verkoop'); await ui.click('Bestellingen'); await ui.click('LT-001');
  await ui.type(ui.input('date'), '2025-01-04');
  assert.equal(ui.input('time').required, true);
  await ui.type(ui.input('time'), '09:57');
  await ui.click('Betaling bevestigen');
  assert.equal(ui.requests[0].date, '2025-01-04T08:57:00.000Z');
});

test('changing the deadline updates only the standard sentence and keeps all custom terms verbatim', async t => {
  const ui = await workspace(t);
  ui.store.settings.terms = 'De objecten zijn drie dagen gereserveerd. Onze eigen tekst.';
  await ui.start(); await ui.click('Instellingen');
  await ui.type(ui.input('deadlineDays'), '5'); await ui.click('Instellingen opslaan');
  assert.equal(ui.store.settings.terms, 'De objecten zijn 5 dagen gereserveerd. Onze eigen tekst.');
  await ui.type(ui.input('deadlineDays'), '1'); await ui.click('Instellingen opslaan');
  assert.equal(ui.store.settings.terms, 'De objecten zijn één dag gereserveerd. Onze eigen tekst.');
  await ui.type(ui.input('terms'), 'Wij maken andere afspraken.');
  await ui.type(ui.input('deadlineDays'), '3'); await ui.click('Instellingen opslaan');
  assert.equal(ui.store.settings.terms, 'Wij maken andere afspraken.');
});

test('reapplying custom terms keeps the newer deadline in the standard first sentence', async t => {
  const ui = await workspace(t);
  ui.store.settings.terms = 'De objecten zijn drie dagen gereserveerd. Oude afspraak.';
  await ui.start(); await ui.click('Instellingen');
  await ui.type(ui.input('terms'), 'De objecten zijn drie dagen gereserveerd. Mijn afspraak.');
  ui.store.settings.deadlineDays = 5;
  ui.store.settings.terms = 'De objecten zijn 5 dagen gereserveerd. Oude afspraak.';
  ui.store.settingsVersion++;
  await ui.click('Instellingen opslaan'); await ui.click('Mijn wijzigingen opnieuw toepassen');
  assert.equal(ui.input('terms').value, 'De objecten zijn 5 dagen gereserveerd. Mijn afspraak.');
  await ui.click('Instellingen opslaan');
  assert.equal(ui.store.settings.terms, 'De objecten zijn 5 dagen gereserveerd. Mijn afspraak.');
});

test('a narrow 90-day heart report groups the bars but preserves all daily values in the table', async t => {
  const ui = setupDom();
  const oldFetch = globalThis.fetch;
  const {createRoot} = await import('react-dom/client');
  const {Hearts} = await import('./hearts');
  const root = createRoot(ui.container);
  t.after(async () => { await act(async () => root.unmount()); globalThis.fetch = oldFetch; ui.cleanup(); });
  const series = Array.from({length: 90}, (_, i) => ({
    day: new Date(Date.UTC(2025,0,1+i)).toISOString().slice(0,10), added: 2, removed: 1, ordered: 0,
  }));
  globalThis.fetch = async () => Response.json({
    series, plan: 'pro', enabled: true, startedAt: series[0].day, updatedAt: series[89].day,
    from: series[0].day, to: series[89].day, totals: {added:180,removed:90,objects:1},
    categories: [], rows: [], totalRows: 0, pages: 1, page: 1,
  });
  await act(async () => { root.render(<Hearts items={[]} onEdit={() => {}}/>); await settle(); });
  assert.equal(ui.container.querySelectorAll('.hi-bar-pair').length, 13);
  assert.equal(ui.container.querySelectorAll('.hi-data tbody tr').length, 90);
  assert.match(ui.container.querySelector('.hi-bar-pair')!.getAttribute('title')!, /14 toegevoegd, 7 verwijderd/);
});

test('a failed session check cannot show the local login form for an online owner', async t => {
  const ui = setupDom(), oldFetch = globalThis.fetch;
  const {createRoot} = await import('react-dom/client');
  const {Admin} = await import('./admin');
  const root = createRoot(ui.container);
  t.after(async () => { await act(async () => root.unmount()); globalThis.fetch = oldFetch; ui.cleanup(); });
  let calls = 0;
  globalThis.fetch = async () => ++calls === 1 ? Response.json({ error: 'Offline' }, {status:503})
    : Response.json({ configured: true, authenticated: false, local: false });
  await act(async () => { root.render(<Admin/>); await settle(); });
  assert.equal(ui.container.querySelector('form'), null);
  await act(async () => { button(ui.container,'Opnieuw proberen').click(); await settle(); });
  assert.ok(ui.container.querySelector('input[type=email]'));
});
