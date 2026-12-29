'use client';
import { displayProductTitle, shortProductTitle } from '@/lib/product-title';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowUpRight, Copy, Heart, X } from 'lucide-react';
import { Dialog } from './dialog';
import { LegalLinks } from './legal-page';
import { heartOrderContext } from '@/lib/hearts/client';
import type { CollectionObject } from '@/lib/collection';
import { dateTime, money, pickupDateLabel, type OrderLine, type PublicSettings } from '@/lib/backend/types';

export type ReservationResult = { mailQueued?: boolean; pickupDeadline?: string; pricePending?: boolean; paymentPending?: boolean; id: string; reference: string; title: string; lines?: OrderLine[]; priceCents: number; status: string; fulfilment?: string; deadline: string; bank: { beneficiary: string; iban: string; instructions: string }; paidCents: number; token?: string; local: boolean };
export function ReservationConfirmation({ result: initialResult, standalone = false }: { result: ReservationResult; standalone?: boolean }) {
  const [result, setResult] = useState(initialResult);
  const [statusError, setStatusError] = useState('');
  const retry = useRef<() => Promise<void>>(undefined);
  const [checking, setChecking] = useState(false);
  useEffect(() => { setResult(initialResult); setStatusError(''); }, [initialResult]);
  useEffect(() => {
    if (!initialResult.token || !['active', 'expired'].includes(result.status)) return;
    let cancelled = false; let loading = false; let lastLoaded = Date.now(); let failures = 0; let timer: ReturnType<typeof setTimeout>; const controller = new AbortController();
    const refresh = async (manual = false) => {
      if ((!manual && document.hidden) || loading) return;
      loading = true;
      try {
        const response = await fetch('/api/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'status', token: initialResult.token }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) });
        const body = await response.json();
        if (response.status === 404) {
          if (!cancelled) setResult(previous => ({ ...previous, status: 'invalid' }));
          return;
        }
        if (!response.ok) throw new Error();
        if (!cancelled) { lastLoaded = Date.now(); failures = 0; setResult({ ...body, token: initialResult.token }); setStatusError(''); }
      } catch { failures++; if (!cancelled) setStatusError('De actuele bestelstatus kan niet worden opgehaald. Controleer je verbinding en probeer opnieuw.'); }
      finally { loading = false; }
    };
    const schedule = () => { timer = setTimeout(async () => { await refresh(); if (!cancelled) schedule(); }, Math.min(300000, 60000 * 2 ** failures)); };
    retry.current = async () => {
      setChecking(true);
      try { await refresh(true); } finally { setChecking(false); }
    };
    if (result.status === 'active') schedule();
    const focus = () => { if (Date.now() - lastLoaded >= 60000) void refresh(); }; window.addEventListener('focus', focus);
    return () => { cancelled = true; retry.current = undefined; controller.abort(); clearTimeout(timer); window.removeEventListener('focus', focus); };
  }, [initialResult.token, result.status]);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { resultHeading.current?.focus(); }, []);
  const [copyMessage, setCopyMessage] = useState('');
  async function copy(value: string, label: string) {
    try { await navigator.clipboard.writeText(value); setCopyMessage(label + ' gekopieerd.'); }
    catch { setCopyMessage('Kopiëren lukt hier niet. Selecteer de tekst of houd de link ingedrukt om zelf te kopiëren.'); }
  }
  const paid = !result.pricePending && !result.paymentPending && result.priceCents > 0 && result.paidCents >= result.priceCents;
  const active = result.status === 'active';
  const [elapsed, setElapsed] = useState('');
  useEffect(() => {
    if (!active || paid) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const remaining = Date.parse(result.deadline) - Date.now();
      if (remaining > 0) timer = setTimeout(check, Math.min(remaining, 2_147_483_647));
      else setElapsed(result.deadline);
    };
    check();
    return () => clearTimeout(timer);
  }, [active, paid, result.deadline]);
  const overdue = active && !paid && (elapsed === result.deadline || Date.parse(result.deadline) <= Date.now());
  const url = result.token && typeof window !== 'undefined' ? `${window.location.origin}/reservation#${result.token}` : '';
  const Heading = standalone ? 'h1' : 'h2';
  if (result.status === 'invalid') return <div className="reservation-confirmation">
    <Heading>Deze privélink is niet meer geldig.</Heading>
    <p role="alert">Open de meest recente link of <a href="mailto:katrien@lothuus.be">mail Katrien</a> met je referentie {result.reference}.</p>
  </div>;
  return <div className="reservation-confirmation">
    <Heading ref={resultHeading} tabIndex={-1}>{result.status === 'expired' ? 'Je betaalafspraak is vervallen.' : result.status === 'cancelled' ? 'Bestelling geannuleerd.' : result.status === 'completed' ? 'Bedankt voor je aankoop.' : paid ? 'Je betaling is bevestigd.' : 'Voor jou gereserveerd.'}</Heading>
    <p className="order-reference">{result.reference}</p>
    {result.lines ? <ul className="order-lines">{result.lines.map(line => <li key={line.itemId}>{line.image && <img src={line.image} alt="" width={52} height={60} />}<span>{displayProductTitle(line.title)}{line.productNumber && <small>{line.productNumber}</small>}</span><strong>{line.pricePending ? 'Prijs te bevestigen' : money(line.priceCents)}</strong></li>)}</ul> : <p>{displayProductTitle(result.title)}</p>}
    {!standalone && url && <p className="reservation-local">{result.mailQueued && 'Je bevestiging is klaargezet voor verzending. '}Bewaar je privélink om je bestelling later te bekijken.</p>}
    {statusError && <p className="reservation-error" role="alert">{statusError}</p>}
    {overdue && !statusError && <p>{result.paidCents > 0 ? `We hebben ${money(result.paidCents)} ontvangen. Katrien controleert het resterende bedrag.` : 'De reservatietermijn is voorbij.'} Wacht op bevestiging voordat je nog iets overmaakt. <a className="text-link" href="mailto:katrien@lothuus.be">Mail Katrien</a></p>}
    {url && (overdue || statusError || result.status === 'expired') && <button type="button" className="text-link" disabled={checking} onClick={() => void retry.current?.()}>{checking ? 'Status ophalen…' : 'Status vernieuwen'}</button>}
    {active && !overdue && !statusError && result.paymentPending && <><p>Je selectie is ontvangen en de objecten zijn tijdelijk voor je gereserveerd tot <strong>{dateTime(result.deadline)}</strong>.</p><p>{result.pricePending ? 'Katrien bevestigt nog de prijs en de betaalafspraak.' : 'Katrien bezorgt je nog de betaalgegevens.'} Wacht op haar bericht voordat je betaalt.</p></>}
    {active && !paid && !overdue && !result.paymentPending && !statusError && <><p>Betaal binnen de reservatietermijn via overschrijving. Zodra Katrien je volledige betaling heeft ontvangen, mailt ze je om het afhalen af te spreken. Je hebt na betaling maximaal drie maanden om je objecten op te halen.</p><dl className="reservation-facts"><div><dt>Totaal</dt><dd>{money(result.priceCents)}</dd></div><div><dt>Nog te betalen</dt><dd>{money(Math.max(0, result.priceCents - result.paidCents))}</dd></div><div><dt>Begunstigde</dt><dd>{result.bank.beneficiary}</dd></div><div><dt>IBAN</dt><dd>{result.bank.iban}</dd></div><div><dt>Referentie</dt><dd>{result.reference}</dd></div><div><dt>Betaal uiterlijk</dt><dd>{dateTime(result.deadline)}</dd></div></dl><div className="order-actions">
      <button className="text-link" onClick={() => void copy(result.bank.iban, 'IBAN')}>Kopieer IBAN <Copy size={15} /></button>
      <button className="text-link" onClick={() => void copy(result.reference, 'Referentie')}>Kopieer referentie <Copy size={15} /></button>
    </div><p>Gebruik de referentie en je volledige naam als mededeling.</p><p>{result.bank.instructions}</p></>}
    {active && paid && <p>Je objecten staan voor je klaar. {result.fulfilment === 'pickup_arranged' ? 'Het ophalen is afgesproken.' : 'Katrien neemt persoonlijk contact op om het ophalen af te spreken.'} {result.pickupDeadline && <>Haal je objecten uiterlijk op <strong>{pickupDateLabel(result.pickupDeadline)}</strong>.</>}</p>}
    {result.status === 'completed' && <p>Je objecten zijn overgedragen. Veel plezier met je vondsten.</p>}
    {(result.status === 'cancelled' || result.status === 'expired') && <p>Maak geen bedrag meer over. Heb je al overgeschreven? <a href="mailto:katrien@lothuus.be">Mail Katrien</a> en vermeld je bestelreferentie.</p>}
    {url && !standalone && <div className="order-actions order-private-link">
      <a className="text-link" href={url}>Bekijk je bestelling<ArrowUpRight size={16} /></a>
      <button className="text-link" onClick={() => void copy(url, 'Privélink')}>Kopieer privélink <Copy size={15} /></button>
    </div>}
    {copyMessage && <p role="status">{copyMessage}</p>}
  </div>;
}

export type SelectionObject = CollectionObject & { missing?: boolean };
export type CheckoutDraft = { name: string; email: string; phone: string; message: string };
type CheckoutPayload = { items: { itemId: string; expectedPrice: number | null; expectedVersion: number }[]; contact: { name: string; email: string; phone: string; channel: 'email' }; message: string; termsVersion: string; accepted: boolean; website: string };
export type CheckoutAttempt = { fingerprint: string; key: string; payload: CheckoutPayload; unconfirmed: boolean; measurement?: Awaited<ReturnType<typeof heartOrderContext>>; measurementReady?: boolean };
export const canOrder = (object: SelectionObject) => !object.missing && (!!object.version || /^[KPGTHI]\d{3}$/.test(object.id)) && object.availability !== 'reserved' && object.availability !== 'sold';
export function SelectionDialog({ objects, settings, catalogueError = false, onClose, onRemove, onOpen, onOrdered, onRefresh, draft, onDraft, attempt }: { objects: SelectionObject[]; settings: PublicSettings | null; catalogueError?: boolean; onClose: () => void; onRemove: (id: string) => void; onOpen: (object: CollectionObject) => void; onOrdered: (ids: string[]) => void; onRefresh: () => void; draft: CheckoutDraft; onDraft: (draft: CheckoutDraft) => void; attempt: { current: CheckoutAttempt | null } }) {
  const [step, setStep] = useState<'selection' | 'details'>('selection');
  const [quote, setQuote] = useState('');
  const [result, setResult] = useState<ReservationResult | null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(!!attempt.current?.unconfirmed);
  const heading = useRef<HTMLHeadingElement>(null);
  const sending = useRef(false);
  const available = objects.filter(canOrder);
  const blockedCount = objects.length - available.length;
  const pricePending = available.some(object => !object.priceCents);
  const total = available.reduce((sum, object) => sum + (object.priceCents || 0), 0);
  const count = available.length;
  const countLabel = count === 1 ? '1 object' : `${count} objecten`;
  const totalLabel = pricePending ? 'Prijs te bevestigen' : money(total);
  const currentQuote = JSON.stringify([settings?.termsVersion, settings?.deadlineDays, settings?.ready,
    objects.map(o => [o.id, o.version, o.priceCents, o.availability, o.missing])]);
  const changed = quote !== currentQuote;
  const closed = settings?.acceptsReservations === false;
  const disabled = !settings || catalogueError || closed || count === 0 || count > 50;
  useEffect(() => { heading.current?.focus(); }, [step, result, uncertain, error]);
  async function sendAttempt(pending: CheckoutAttempt) {
    if (sending.current) return;
    sending.current = true; setError(''); setBusy(true);
    try {
      if (!pending.measurementReady) { pending.measurement = await heartOrderContext(); pending.measurementReady = true; }
      // Retain the exact request until the server has given a definitive answer.
      // A catalogue refresh may already show these objects as reserved by this request.
      pending.unconfirmed = true;
      const response = await fetch('/api/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...pending.payload, key: pending.key, measurement: pending.measurement }), signal: AbortSignal.timeout(20000) });
      const body = await response.json();
      if (!response.ok) {
        if (body.rejected || (response.status < 500 && ![408, 429].includes(response.status))) {
          pending.unconfirmed = false;
          attempt.current = null;
          if (response.status === 409 || step === 'selection') { setStep('selection'); onRefresh(); }
        }
        throw new Error(body.error || 'Reserveren is tijdelijk niet mogelijk.');
      }
      pending.unconfirmed = false; attempt.current = null;
      setResult(body); onOrdered(pending.payload.items.map(item => item.itemId));
    } catch (e) {
      setError((e as Error).name === 'TimeoutError' || e instanceof TypeError || e instanceof SyntaxError
        ? 'We hebben nog geen bevestiging ontvangen. Controleer je verbinding.'
        : (e as Error).message || 'Reserveren is niet gelukt. Je selectie blijft bewaard.');
    }
    finally { setUncertain(pending.unconfirmed); setBusy(false); sending.current = false; }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (step !== 'details' || !settings || disabled || changed || busy || uncertain) return;
    const f = new FormData(event.currentTarget);
    if (!f.has('accepted')) return;
    const payload: CheckoutPayload = { items: available.map(object => ({ itemId: object.id, expectedPrice: object.priceCents || null, expectedVersion: object.version || 1 })), contact: { name: String(f.get('name') || ''), email: String(f.get('email') || ''), phone: String(f.get('phone') || ''), channel: 'email' }, message: String(f.get('message') || ''), termsVersion: settings.termsVersion, accepted: f.has('accepted'), website: String(f.get('website') || '') };
    const fingerprint = JSON.stringify(payload);
    if (!attempt.current || attempt.current.fingerprint !== fingerprint) attempt.current = { fingerprint, key: crypto.randomUUID(), payload, unconfirmed: false };
    await sendAttempt(attempt.current);
  }
  const lines = (items: SelectionObject[]) => <ul className="saved-list cart-list">{items.map(object =>
    <li key={object.id}>
      <button className="cart-object" onClick={event => { event.currentTarget.focus({ preventScroll: true }); onOpen(object); }} disabled={busy || object.missing || !object.image} aria-label={`Bekijk ${displayProductTitle(object.title)}`}>
        {object.image && <img src={object.image} alt="" width={64} height={74} loading="lazy" />}
        <span><strong>{shortProductTitle(object.title)}</strong><small>{!settings ? 'Beschikbaarheid onbekend' : object.missing ? 'Niet meer in de collectie' : object.availability === 'reserved' ? 'Gereserveerd' : object.availability === 'sold' ? 'Verkocht' : 'Beschikbaar'}</small></span>
      </button>
      <div className="cart-price">{canOrder(object) && (object.priceCents ? money(object.priceCents) : 'Prijs te bevestigen')}</div>
      {step === 'selection' && <button className="icon-button" disabled={busy} aria-label={`${displayProductTitle(object.title)} verwijderen`} onClick={() => onRemove(object.id)}><X size={18} /></button>}
    </li>)}</ul>;

  return <Dialog title={result ? 'Reservering ontvangen' : 'Mijn selectie'} onClose={onClose} dismissible={!busy} className="selection-dialog cart-dialog">
    {result ? <><ReservationConfirmation result={result} /><button className="primary-button" onClick={onClose}>Verder kijken<ArrowUpRight size={17} /></button></> : <>
      {step === 'details' && !uncertain && <button className="cart-back text-link" disabled={busy} onClick={() => { setStep('selection'); setError(''); }}><ArrowLeft size={16} />Terug naar je selectie</button>}
      <h2 ref={heading} tabIndex={-1}>{uncertain ? 'Je vorige aanvraag' : step === 'selection' ? 'Mijn selectie' : 'Je selectie reserveren'}</h2>
      {error && <p className="reservation-error" role="alert">{error}</p>}
      {uncertain ? <div className="cart-actions">
        <p className="cart-explanation" role="status">Je eerdere aanvraag kan al ontvangen zijn. Is ze niet aangekomen, dan plaatsen we bij het opnieuw proberen dezelfde reservering alsnog.</p>
        <button type="button" className="primary-button" disabled={busy} onClick={() => { if (attempt.current) void sendAttempt(attempt.current); }}>{busy ? 'Even geduld…' : 'Reservering opnieuw proberen'}<ArrowUpRight size={17} /></button>
      </div> : <>
        {catalogueError ? <p className="reservation-error" role="alert">Beschikbaarheid niet bijgewerkt. <button className="text-link" onClick={onRefresh}>Opnieuw proberen</button></p>
          : !settings && <p role="status">De actuele beschikbaarheid wordt opgehaald…</p>}
        {closed && <p className="cart-explanation" role="status">Nieuwe reserveringen zijn tijdelijk gesloten. Je selectie blijft bewaard.</p>}
        {step === 'selection' && (objects.length ? <>
          {lines(objects)}
          {count > 0 && <div className="cart-total"><span>{blockedCount ? 'Subtotaal' : 'Totaal'}</span><strong>{totalLabel}</strong></div>}
          {settings && blockedCount > 0 && <p className="cart-explanation">{count ? 'Alleen de beschikbare objecten gaan mee. De overige favorieten blijven in je selectie.' : 'Deze objecten zijn nu niet beschikbaar. Ze blijven in je selectie.'}</p>}
          {count > 50 && <p role="alert">Je kunt maximaal 50 objecten samen reserveren.</p>}
          {count > 0 && <div className="cart-actions">
            <p className="cart-explanation">{pricePending || !settings?.ready ? 'Katrien bevestigt eerst de prijs en betaalafspraak.' : 'Je betaalt later via overschrijving.'} Je haalt je bestelling op afspraak af in Aalter. <a className="text-link" href="/afhalen" target="_blank" rel="noreferrer">Afhalen en contact <ArrowUpRight size={13} aria-hidden="true" /></a></p>
            <button className="primary-button" disabled={disabled} onClick={() => { setQuote(currentQuote); setStep('details'); setError(''); }}>{blockedCount ? `Verder met ${countLabel}` : 'Verder naar je gegevens'}<ArrowUpRight size={18} /></button>
          </div>}
          <button className="text-link" onClick={onClose}>Verder kijken<ArrowUpRight size={16} /></button>
        </> : <div className="empty-selection"><Heart size={32} strokeWidth={1.2} /><p>Open een object en kies ‘Bewaar in mijn selectie’. Je kunt je favorieten hier samen reserveren.</p><button className="text-link" onClick={onClose}>Ontdek de collectie<ArrowUpRight size={16} /></button></div>)}
        {step === 'details' && settings && <>
          {changed ? <p className="reservation-error" role="alert">Je selectie of de afspraken zijn gewijzigd. Bekijk je selectie opnieuw.</p>
            : <details className="cart-summary"><summary>{countLabel} · {totalLabel}</summary>{lines(available)}</details>}
        </>}
      </>}
      <form hidden={step !== 'details' || uncertain} className="enquiry-form checkout-form" onChange={event => { const f = new FormData(event.currentTarget); onDraft({ name: String(f.get('name') || ''), email: String(f.get('email') || ''), phone: String(f.get('phone') || ''), message: String(f.get('message') || '') }); }} onSubmit={submit}>
        <fieldset disabled={busy}>
          <label>Naam<input defaultValue={draft.name} name="name" required minLength={2} maxLength={120} autoComplete="name" /></label>
          <label>E-mailadres<span id="checkout-email-help" className="checkout-email-help">Hier sturen we je bevestiging en betaalinformatie naartoe.</span><input aria-label="E-mailadres" aria-describedby="checkout-email-help" defaultValue={draft.email} name="email" required type="email" maxLength={180} autoComplete="email" /></label>
          <details className="checkout-optional"><summary>Iets toevoegen? (optioneel)</summary><label>Telefoon <span>(optioneel)</span><input defaultValue={draft.phone} name="phone" type="tel" maxLength={40} autoComplete="tel" /></label>
          <label>Bericht <span>(optioneel)</span><textarea defaultValue={draft.message} name="message" rows={3} maxLength={3000} /></label></details>
          <div className="reservation-honeypot" aria-hidden="true"><label>Website<input name="website" tabIndex={-1} autoComplete="off" defaultValue="" /></label></div>
          {settings && <p className="cart-explanation">Je reserveert voor {settings.deadlineDays} {settings.deadlineDays === 1 ? 'dag' : 'dagen'}. {pricePending || !settings.ready ? 'Wacht met betalen tot Katrien de prijs en betaalafspraak bevestigt.' : 'Je ontvangt de gegevens voor de overschrijving na het reserveren.'} Na betaling mailt Katrien je voor een afspraak. Haal je bestelling binnen drie maanden na betaling op.</p>}
          <p className="cart-explanation">{settings?.pickup}</p>
          {(settings?.terms || settings?.privacy) && <details>
            <summary>Afspraken en privacy bij je reservering</summary>
            {settings.terms && <p className="reservation-policy">{settings.terms}</p>}
            {settings.privacy && <p className="reservation-policy">{settings.privacy}</p>}
          </details>}
          <LegalLinks newTab />
          <label className="reservation-checkbox"><input key={currentQuote} name="accepted" type="checkbox" required /><span>Ik wil deze selectie laten reserveren.</span></label>
          <button type="submit" className="primary-button" disabled={busy || changed || disabled}>{busy ? 'Je selectie reserveren…' : 'Selectie reserveren'}<ArrowUpRight size={17} /></button>
        </fieldset>
      </form>
    </>}
  </Dialog>;
}
