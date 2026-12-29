import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { renderToStaticMarkup } from 'react-dom/server';
import { act } from 'react';
import { setupDom, settle, button } from '../test/dom';
import { objects, pickupCollectionHashes } from '../lib/collection';

test('the homepage starts without a product dialog before a visitor selects an object', async () => {
  const require = createRequire(import.meta.url), previousCss = require.extensions['.css'];
  require.extensions['.css'] = () => {};
  try {
    const { Lothuus } = await import('./lothuus');
    const html = renderToStaticMarkup(<Lothuus />);
    assert.match(html, /id="collectie"/);
    assert.match(html, /href="\/afhalen">Afhalen en contact/);
    assert.match(html, /<footer class="site-footer" inert=""/);
    assert.doesNotMatch(html, /<dialog\b/);
    assert.doesNotMatch(html, /class="detail-content"/);
  } finally {
    if (previousCss) require.extensions['.css'] = previousCss; else delete require.extensions['.css'];
  }
});

test('pickup links remember each card, with a direct route to the collection for unknown origins', async () => {
  const ui = setupDom();
  try {
    const { default: PickupPage } = await import('../app/afhalen/page');
    const { PickupCard } = await import('./pickup-card');
    for (const [index, hash] of pickupCollectionHashes.entries()) {
      ui.container.innerHTML = renderToStaticMarkup(<PickupCard hash={hash} />);
      const link = ui.container.querySelector('a')!;
      assert.equal(link.search, `?van=${index + 1}`);
      ui.container.innerHTML = renderToStaticMarkup(await PickupPage({ searchParams: Promise.resolve({ van: String(index + 1) }) }));
      assert.equal(ui.container.querySelectorAll(`a[href="/${hash}"]`).length, 3);
    }
    for (const van of [undefined, 'unknown', ['1', '2']]) {
      ui.container.innerHTML = renderToStaticMarkup(await PickupPage({ searchParams: Promise.resolve({ van }) }));
      assert.equal(ui.container.querySelectorAll('a[href="/#collectie"]').length, 3);
    }
  } finally { ui.cleanup(); }
});

test('a failed catalogue can recover, and an object opened from checkout returns to that exact step', async t => {
  const ui = setupDom('http://localhost:3000/#collectie');
  Object.defineProperty(navigator, 'userAgent', { value: 'iPhone' });
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  class Observer { observe() {} disconnect() {} }
  const globals = { location: window.location, history: window.history, Element: window.Element, MutationObserver: window.MutationObserver,
    ResizeObserver: Observer, IntersectionObserver: Observer, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {} };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const { createRoot } = await import('react-dom/client');
  const { Lothuus } = await import('./lothuus');
  const root = createRoot(ui.container);
  const item = { ...objects[0], priceCents: 3800, version: 1, title: 'REINER datumstempel' };
  localStorage.setItem('lothuus-selection', JSON.stringify([item.id]));
  let now = Date.now(), offline = true, available = true;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url !== '/api/catalogue') return Response.json({});
    if (offline) throw new DOMException('Timed out', 'TimeoutError');
    return Response.json({ objects: available ? [item] : [], settings: { acceptsReservations: true, ready: true, deadlineDays: 3 } });
  });
  try {
    await act(async () => { root.render(<Lothuus />); await settle(); });
    assert.match(ui.container.textContent!, /De collectie kon niet worden geladen/);
    assert.equal(ui.container.querySelector('[data-object]'), null, 'no static import is presented as current stock');
    offline = false;
    await act(async () => { button(ui.container, 'Opnieuw proberen').click(); await settle(); });
    assert.equal(ui.container.querySelectorAll('[data-object]').length, 1);
    await act(async () => button(ui.container, 'Keramiek').click());
    await act(async () => button(ui.container, 'Mijn selectie').click());
    await act(async () => button(ui.container, 'Verder naar je gegevens').click());
    const cart = ui.container.querySelector<HTMLDialogElement>('.cart-dialog')!;
    const summary = cart.querySelector('details')!;
    summary.open = true;
    const origin = cart.querySelector<HTMLButtonElement>('.cart-object')!;
    cart.scrollTop = 137;
    await act(async () => { origin.focus(); origin.click(); });
    assert.equal(ui.container.querySelectorAll('dialog[open]').length, 2);
    assert.match(ui.container.querySelector('.detail-dialog .detail-note')!.textContent!, /voor 3 dagen/);
    await act(async () => ui.container.querySelector<HTMLButtonElement>('.detail-dialog .close-dialog')!.click());
    assert.equal(ui.container.querySelector('dialog[open]'), cart);
    assert.equal(cart.scrollTop, 137);
    assert.equal(document.activeElement, origin);
    assert.ok(summary.open);
    assert.equal(document.body.style.overflow, 'hidden');
    await act(async () => cart.querySelector<HTMLButtonElement>('.close-dialog')!.click());
    assert.equal(document.body.style.overflow, '');
    await act(async () => ui.container.querySelector<HTMLButtonElement>('[data-object]')!.click());
    now += 60_001;
    available = false;
    await act(async () => { window.dispatchEvent(new window.Event('focus')); await settle(); });
    assert.equal(ui.container.querySelector('.detail-dialog'), null);
    assert.match(ui.container.querySelector('dialog')!.textContent!, /Niet meer beschikbaar/);
    assert.equal(ui.container.querySelector('.category-filters [aria-pressed=true]')?.textContent, 'Alles');
    assert.equal(localStorage.getItem('lothuus-selection'), JSON.stringify([item.id]));
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
    }
    ui.cleanup();
  }
});
