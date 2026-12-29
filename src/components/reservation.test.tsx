import test from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { setupDom, settle, button } from '../test/dom';
import { initialStore } from '../lib/backend/repository';
import { checkout } from '../lib/backend/service';
import { objects } from '../lib/collection';
import type { CheckoutAttempt } from './reservation';

test('an active reservation refreshes at a bounded pace and stops after a terminal response', async t => {
  const ui = setupDom(), originalFetch = globalThis.fetch;
  Object.defineProperty(document,'hidden',{value:false,configurable:true});
  const { createRoot } = await import('react-dom/client');
  const { ReservationConfirmation } = await import('./reservation');
  const root = createRoot(ui.container); let requests = 0;
  const result = { id:'reservation',reference:'LT-TEST',title:'Object',priceCents:1000,paidCents:0,paymentPending:true,status:'active',deadline:new Date().toISOString(),bank:{beneficiary:'',iban:'',instructions:''},local:true,token:'a'.repeat(64) };
  globalThis.fetch = async () => { requests++; return Response.json({...result,status:'completed'}); };
  t.mock.timers.enable({apis:['setTimeout']});
  try {
    await act(async()=>{root.render(<ReservationConfirmation result={result}/>);});
    await act(async()=>{t.mock.timers.tick(15000);await settle();});assert.equal(requests,0);
    await act(async()=>{t.mock.timers.tick(45000);await settle();});assert.equal(requests,1);
    await act(async()=>{t.mock.timers.tick(3600000);await settle();});assert.equal(requests,1);
    assert.match(ui.container.textContent||'',/Bedankt voor je aankoop/);
  } finally { await act(async()=>root.unmount());t.mock.timers.reset();globalThis.fetch=originalFetch;ui.cleanup(); }
});

test('a lost checkout response is recovered after the catalogue changes and the dialog reopens', async () => {
  const ui = setupDom(), originalFetch = globalThis.fetch;
  const { createRoot } = await import('react-dom/client');
  const { SelectionDialog } = await import('./reservation');
  let root = createRoot(ui.container);
  const store = initialStore(), attempt: { current: CheckoutAttempt | null } = { current: null }, requests: object[] = [];
  ui.dom.window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
  let failFirst!: () => void;
  let ordered: string[] = [];
  const available = { ...objects[0], version: 1, availability: 'available' as const };
  const settings = { ...store.settings, acceptsReservations: true, ready: false };
  const render = (reserved = false) => <SelectionDialog objects={[{ ...available, availability: reserved ? 'reserved' : 'available' }]} settings={{ ...settings, acceptsReservations: !reserved, termsVersion: reserved ? 'changed' : settings.termsVersion }} draft={{ name: 'Test Klant', email: 'customer@example.test', phone: '', message: '' }} onDraft={() => {}} attempt={attempt} onClose={() => {}} onRemove={() => {}} onOpen={() => {}} onOrdered={ids => { ordered = ids; }} onRefresh={() => {}} />;
  globalThis.fetch = async (_url, options) => {
    const payload = JSON.parse(String(options?.body)); requests.push(payload);
    const result = checkout(store, payload);
    if (requests.length === 1) return new Promise<Response>((_resolve, reject) => { failFirst = () => reject(new TypeError('Connection lost after the server committed')); });
    return Response.json(result);
  };
  try {
    await act(async () => { root.render(render()); });
    await act(async () => { button(ui.container, 'Verder naar je gegevens').click(); });
    const form = ui.container.querySelector<HTMLFormElement>('.checkout-form')!;
    form.querySelector<HTMLInputElement>('[name="accepted"]')!.checked = true;
    await act(async () => { form.dispatchEvent(new ui.dom.window.Event('submit', { bubbles: true, cancelable: true })); await settle(); });
    assert.equal(ui.container.querySelector<HTMLButtonElement>('.close-dialog')!.disabled, true);
    await act(async () => { ui.container.querySelector('dialog')!.dispatchEvent(new ui.dom.window.Event('cancel', { cancelable: true })); });
    assert.equal(ui.container.querySelector('dialog')!.classList.contains('is-closing'), false);
    await act(async () => { failFirst(); await settle(); });
    assert.equal(store.reservations.length, 1);
    assert.equal(attempt.current?.unconfirmed, true);
    assert.equal(button(ui.container, 'Reservering opnieuw proberen').disabled, false);
    await act(async () => { root.unmount(); });
    root = createRoot(ui.container);
    await act(async () => { root.render(render(true)); });
    await act(async () => { button(ui.container, 'Reservering opnieuw proberen').click(); await settle(); });
    assert.deepEqual(requests[1], requests[0]);
    assert.equal(store.reservations.length, 1);
    assert.deepEqual(ordered, [available.id]);
    assert.match(ui.container.textContent || '', /Voor jou gereserveerd/);
    assert.equal(attempt.current, null);
  } finally { await act(async () => { root.unmount(); }); globalThis.fetch = originalFetch; ui.cleanup(); }
});

test('the private reservation fragment survives a failed request, retry and page remount', async () => {
  const token = 'a'.repeat(64), ui = setupDom(`http://localhost:3000/reservation#${token}`), originalFetch = globalThis.fetch;
  const { createRoot } = await import('react-dom/client');
  const { default: ReservationPage } = await import('../app/reservation/page');
  let root = createRoot(ui.container), requests = 0;
  globalThis.fetch = async (_url, options) => {
    assert.equal(JSON.parse(String(options?.body)).token, token); requests++;
    if (requests === 1) throw new TypeError('Offline');
    return Response.json({ id: 'reservation', reference: 'LT-TEST', title: 'Object', priceCents: 1000, paidCents: 0, paymentPending: true, status: 'active', deadline: new Date().toISOString(), bank: {}, local: true });
  };
  try {
    await act(async () => { root.render(<ReservationPage />); await settle(); });
    assert.equal(ui.dom.window.location.hash, `#${token}`);
    await act(async () => { button(ui.container, 'Opnieuw proberen').click(); await settle(); });
    assert.match(ui.container.textContent || '', /LT-TEST/);
    await act(async () => { root.unmount(); }); root = createRoot(ui.container);
    await act(async () => { root.render(<ReservationPage />); await settle(); });
    assert.equal(requests, 3); assert.equal(ui.dom.window.location.hash, `#${token}`);
    assert.match(ui.container.textContent || '', /LT-TEST/);
  } finally { await act(async () => { root.unmount(); }); globalThis.fetch = originalFetch; ui.cleanup(); }
});

test('only available objects enter the quote and changed selections or terms clear consent', async () => {
  const ui = setupDom(), originalFetch = globalThis.fetch;
  const { createRoot } = await import('react-dom/client');
  const { SelectionDialog } = await import('./reservation');
  const root = createRoot(ui.container);
  const items = objects.slice(0, 3).map((o, index) => ({ ...o, priceCents:index === 2 ? undefined : 1200, availability:index === 2 ? 'reserved' as const : 'available' as const }));
  const settings = { ...initialStore().settings, terms:'Aanvullende afspraken', privacy:'Test privacy', acceptsReservations:true, ready:true };
  const draft = {name:'Proefklant', email:'klant@example.invalid', phone:'', message:''};
  const attempt: { current: CheckoutAttempt | null } = { current:null };
  const ordered: string[] = [];
  const render = (count:number, version = '1', offline = false) => <SelectionDialog objects={items.slice(3-count)} settings={offline ? null : {...settings,termsVersion:version}} catalogueError={offline} draft={draft} onDraft={()=>{}} attempt={attempt} onClose={()=>{}} onOpen={()=>{}} onRemove={()=>{}} onRefresh={()=>{}} onOrdered={ids=>ordered.push(...ids)} />;
  const accepted = () => ui.container.querySelector<HTMLInputElement>('[name=accepted]')!;
  const click = (name:string) => act(async () => {button(ui.container,name).click();await settle();});
  globalThis.fetch = async (_, options) => {
    const payload = JSON.parse(String(options?.body));
    assert.deepEqual(payload.items.map((v: {itemId:string})=>v.itemId), [items[1].id]);
    assert.equal(payload.termsVersion,'2');
    return Response.json({status:'completed',title:'Vaas',reference:'LT-TEST'});
  };
  try {
    await act(async () => root.render(render(3)));
    assert.match(ui.container.querySelector('.cart-total')!.textContent!, /24,00/);
    await click('Verder met 2 objecten');
    assert.match(ui.container.textContent!,/Aanvullende afspraken/);
    assert.equal(ui.container.querySelectorAll('.cart-summary li').length,2);
    await act(async () => root.render(render(3,'1',true)));
    assert.match(ui.container.textContent!,/Beschikbaarheid niet bijgewerkt/);
    assert.doesNotMatch(ui.container.textContent!,/Je reserveert voor\s+dagen|afspraken zijn gewijzigd/);
    assert.equal(button(ui.container,'Selectie reserveren').disabled,true);
    await act(async () => root.render(render(3)));
    accepted().checked = true;
    await click('Terug naar je selectie');
    await act(async () => root.render(render(2)));
    await click('Verder met 1 object');
    assert.equal(accepted().checked,false);
    accepted().checked = true;
    await act(async () => root.render(render(2,'2')));
    assert.equal(accepted().checked,false);
    assert.equal(button(ui.container,'Selectie reserveren').disabled,true);
    await click('Terug naar je selectie');
    await click('Verder met 1 object');
    assert.equal(ui.container.querySelector<HTMLInputElement>('[name=email]')!.value,draft.email);
    accepted().checked = true;
    await click('Selectie reserveren');
    assert.deepEqual(ordered,[items[1].id]);
  } finally {await act(async()=>root.unmount());globalThis.fetch=originalFetch;ui.cleanup();}
});

test('retry before the first successful send reuses the same key and definitive refusals unlock the form',async()=>{
  const ui=setupDom(),originalFetch=globalThis.fetch;
  const {createRoot}=await import('react-dom/client');
  const {SelectionDialog}=await import('./reservation');
  const root=createRoot(ui.container);
  const attempt:{current:CheckoutAttempt|null}={current:null};
  const keys:string[]=[];
  const click = (name:string) => act(async () => {button(ui.container,name).click();await settle();});
  globalThis.fetch=async(_,options)=>{
    keys.push(JSON.parse(String(options?.body)).key);
    if(keys.length===1)throw new TypeError('offline');
    return Response.json({error:'Te veel pogingen.',rejected:true},{status:429});
  };
  try{
    await act(async()=>root.render(<SelectionDialog objects={[objects[0]]} settings={{...initialStore().settings,acceptsReservations:true,ready:false}} draft={{name:'Test',email:'user@example.invalid',phone:'',message:''}} onDraft={()=>{}} attempt={attempt} onClose={()=>{}} onOpen={()=>{}} onRemove={()=>{}} onRefresh={()=>{}} onOrdered={()=>{throw new Error('Rejected order')}}/>));
    await click('Verder naar je gegevens');
    ui.container.querySelector<HTMLInputElement>('[name=accepted]')!.checked=true;
    await click('Selectie reserveren');
    assert.match(ui.container.textContent!,/alsnog/);
    await click('Reservering opnieuw proberen');
    assert.equal(keys.length,2);
    assert.equal(keys[0],keys[1]);
    assert.equal(attempt.current,null);
    assert.equal(button(ui.container,'Selectie reserveren').disabled,false);
    assert.match(ui.container.textContent!,/Te veel pogingen/);
  }finally{await act(async()=>root.unmount());globalThis.fetch=originalFetch;ui.cleanup();}
});

test('overdue partial payments hide bank instructions and expired reservations can be refreshed',async()=>{
  const ui=setupDom(),originalFetch=globalThis.fetch;
  const {createRoot}=await import('react-dom/client');
  const {ReservationConfirmation}=await import('./reservation');
  const root=createRoot(ui.container);
  const result={id:'order',reference:'LT-TEST',title:'Vaas',priceCents:3000,paidCents:500,status:'active',deadline:new Date(0).toISOString(),bank:{beneficiary:'Test',iban:'IBAN-NIET-TONEN',instructions:''},local:true,token:'a'.repeat(64)};
  let calls=0;
  globalThis.fetch=async()=>Response.json(++calls===1?{...result,status:'expired'}:{...result,paidCents:3000});
  try{
    await act(async()=>root.render(<ReservationConfirmation result={result}/>));
    assert.match(ui.container.textContent!,/ontvangen/);
    assert.doesNotMatch(ui.container.textContent!,/IBAN-NIET-TONEN|Betaal uiterlijk/);
    await act(async()=>{button(ui.container,'Status vernieuwen').click();await settle();});
    assert.match(ui.container.textContent!,/vervallen/);
    await act(async()=>{button(ui.container,'Status vernieuwen').click();await settle();});
    assert.match(ui.container.textContent!,/betaling is bevestigd/);
  }finally{await act(async()=>root.unmount());globalThis.fetch=originalFetch;ui.cleanup();}
});

test('an open confirmation stops showing bank details at the deadline and hides a revoked link', async t => {
  const ui = setupDom(), originalFetch = globalThis.fetch;
  const { createRoot } = await import('react-dom/client');
  const { ReservationConfirmation } = await import('./reservation');
  const root = createRoot(ui.container);
  const now = Date.now();
  const result = { id: 'order', reference: 'LT-TEST', title: 'Vaas', priceCents: 3000, paidCents: 0, status: 'active', deadline: new Date(now + 5000).toISOString(), bank: { beneficiary: 'Test', iban: 'BE-NIET-TONEN', instructions: '' }, local: true, token: 'b'.repeat(64) };
  globalThis.fetch = async () => Response.json({}, { status: 404 });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  try {
    await act(async () => root.render(<ReservationConfirmation result={result} />));
    assert.match(ui.container.textContent!, /BE-NIET-TONEN/);
    await act(async () => { t.mock.timers.tick(5000); });
    assert.doesNotMatch(ui.container.textContent!, /BE-NIET-TONEN/);
    await act(async () => { button(ui.container, 'Status vernieuwen').click(); await settle(); });
    assert.match(ui.container.textContent!, /niet meer geldig/);
    assert.equal(ui.container.querySelector('.order-private-link'), null);
  } finally { await act(async () => root.unmount()); t.mock.timers.reset(); globalThis.fetch = originalFetch; ui.cleanup(); }
});
