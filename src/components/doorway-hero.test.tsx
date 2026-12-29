import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { setupDom } from '../test/dom';
import { pickupCollectionHash } from '@/lib/collection';
import { DoorwayHero } from './doorway-hero';

async function mount(reduced = false, hash = '', landscapeTouch = false) {
  const ui = setupDom();
  const w = ui.dom.window;
  if (hash) w.history.replaceState(null, '', hash);
  w.scrollTo = () => {};
  w.HTMLMediaElement.prototype.load = () => {};
  w.HTMLMediaElement.prototype.pause = () => {};
  w.HTMLMediaElement.prototype.play = async () => {};
  if (landscapeTouch) Object.defineProperties(w, { innerWidth: { value: 667 }, innerHeight: { value: 375 } });
  const media = (query: string) => ({ matches: (reduced && query.includes('prefers-reduced-motion')) || (landscapeTouch && query.includes('coarse')), addEventListener() {}, removeEventListener() {} });
  class Observer { observe() {} disconnect() {} }
  const globals = { history: w.history, Element: w.Element, MutationObserver: w.MutationObserver,
    ResizeObserver: Observer, matchMedia: media, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {} };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(ui.container);
  await act(async () => root.render(<DoorwayHero><section id="collectie" tabIndex={-1}>Collectie</section></DoorwayHero>));
  return { ...ui, close: async () => {
    await act(async () => root.unmount());
    for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
    ui.cleanup();
  } };
}

test('skip during loading releases the video and exposes the actual collection', async () => {
  const ui = await mount();
  try {
    const video = ui.container.querySelector('video')!;
    assert.match(video.src, /entrance-desktop\.webm$/);
    assert.equal(ui.container.querySelector('.house-entry-world')!.getAttribute('style')?.includes('hidden'), true);
    await act(async () => ui.container.querySelector<HTMLAnchorElement>('.house-entry-loader-skip')!.click());
    assert.ok(ui.container.querySelector('.house-entry-arrived'));
    assert.equal(video.getAttribute('src'), null);
    assert.equal(ui.container.querySelector('video'), null);
    assert.equal((ui.container.querySelector('.house-entry-world') as HTMLElement).inert, false);
    assert.equal((ui.container.querySelector('.house-entry-world') as HTMLElement).style.visibility, 'visible');
    assert.equal(ui.container.querySelector('canvas'), null);
  } finally { await ui.close(); }
});

test('reduced motion reaches the collection without requesting a video', async () => {
  const ui = await mount(true);
  try {
    assert.ok(ui.container.querySelector('.house-entry-arrived'));
    assert.equal(ui.container.querySelector('video'), null);
    assert.equal((ui.container.querySelector('.house-entry-world') as HTMLElement).inert, false);
  } finally { await ui.close(); }
});


test('returning to the pickup card skips the entrance even with motion enabled', async () => {
  const ui = await mount(false, pickupCollectionHash);
  try {
    assert.ok(ui.container.querySelector('.house-entry-arrived'));
    assert.equal(ui.container.querySelector('.house-entry-loader'), null);
    assert.equal(ui.container.querySelector('video'), null);
    assert.equal((ui.container.querySelector('.house-entry-world') as HTMLElement).inert, false);
  } finally { await ui.close(); }
});

test('a direct collection return leaves the heading in place without playing the film', async () => {
  const ui = await mount(false, '#collectie');
  try {
    assert.equal(ui.container.querySelector('video, .house-entry-loader'), null);
    assert.equal(ui.container.querySelector('h1')!.textContent, 'LOTHUUS Vintage');
    assert.equal(ui.container.querySelector('h1')!.closest('[inert]'), null);
  } finally { await ui.close(); }
});

test('pause, resume and a natural arrival leave only the page content in the tab order', async () => {
  const ui = await mount();
  try {
    const video = ui.container.querySelector('video')!;
    await act(async () => video.dispatchEvent(new window.Event('canplay')));
    const playback = ui.container.querySelector<HTMLButtonElement>('.house-entry-playback')!;
    assert.ok(ui.container.querySelector('.house-entry-loader[inert]'));
    assert.ok(ui.container.querySelector('.house-entry-world[inert]'));
    await act(async () => playback.click());
    assert.equal(playback.getAttribute('aria-label'), 'Hervat de camerarit');
    await act(async () => playback.click());
    assert.equal(playback.getAttribute('aria-label'), 'Pauzeer de camerarit');
    playback.focus();
    await act(async () => video.dispatchEvent(new window.Event('ended')));
    assert.equal(document.activeElement?.id, 'collectie');
    assert.equal(ui.container.querySelector('button, a, video, [inert]'), null);
  } finally { await ui.close(); }
});

test('skipping a failed landscape film clears every control and focuses the collection', async () => {
  const ui = await mount(false, '', true);
  try {
    const video = ui.container.querySelector('video')!;
    assert.match(video.src, /entrance-desktop\.webm$/);
    await act(async () => video.dispatchEvent(new window.Event('error')));
    assert.ok(ui.container.querySelector('.house-entry-loader-error'));
    await act(async () => ui.container.querySelector<HTMLAnchorElement>('.house-entry-loader-skip')!.click());
    await act(async () => video.dispatchEvent(new window.Event('canplay')));
    assert.equal(document.activeElement?.id, 'collectie');
    assert.equal(ui.container.querySelector('video, .house-entry-loader, .house-entry-playback'), null);
  } finally { await ui.close(); }
});
