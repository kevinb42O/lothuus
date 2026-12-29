'use client';
import { useVersionedForm, type RegisterLeave } from './versioned-form';
import { Dialog } from '../dialog';
import { observeFreshness } from '@/lib/client-refresh';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Newspaper, BarChart3, Heart, Bell, Eye, EyeOff, LayoutDashboard, Package, Users, ShoppingBag, Mail, Settings2, ChevronRight, ShieldCheck, ArrowLeft, ArrowUpRight, Check, ChevronDown, Download, LogOut, Plus, Search, X } from 'lucide-react';
import { belgianInstant, belgianCalendarDate, dateTime, money, pickupDateLabel, pickupDeadline, netPaid, reservationLines, type AdminStore, type Customer, type Item, type Settings } from '@/lib/backend/types';
import { Hearts } from './hearts';
import { Visitors } from './visitors';
import { Hosting } from './hosting';
import { CapacityNotice } from './capacity-notice';
import { CapacityDialog } from './capacity-dialog';
import { PLANS, type HostingPlan } from '@/lib/hosting/catalogue';
import { ProductEditor } from './product-editor';
import { ToastProvider, useToast } from './toasts';
import { Inventory, WorkspaceOverview, initialInventory, type Filter } from './inventory';
import { LatestUpdate, Updates, useUpdates } from './updates';
import { adminApi as api, invalidateStoreCache, storeGeneration } from '@/lib/admin-client';
import {useWorkspaceArrival} from './workspace-arrival';
import { trackAdminUsage,flushAdminUsage } from '@/lib/admin-usage-client';
import type { UsageAction } from '@/lib/admin-usage';
import './admin.css';
import './workspace.css';

type Section = 'updates' | 'overview' | 'items' | 'reservations' | 'customers' | 'emails' | 'settings' | 'hearts' | 'hosting' | 'visitors';
type R = AdminStore['reservations'][number];
const mailStatus = { preview: 'Voorbeeld · niet verstuurd', queued: 'Wacht op verzending', sent: 'Aangeboden voor bezorging', failed: 'Verzending mislukt', revoked: 'Ingetrokken' } as const;
const names: Record<Section, string> = { updates: 'Updates', visitors: 'Bezoekers', hosting: 'Hosting & capaciteit', hearts: 'Hartjes', overview: 'Overzicht', items: 'Producten', reservations: 'Bestellingen', customers: 'Klanten', emails: 'E-mailuitbox', settings: 'Instellingen' };
const orderAmount = (r: R) => r.pricePending ? 'Prijs te bevestigen' : money(r.priceCents);
const labelStatus = (r: R) => r.status === 'active' && r.paymentPending ? r.pricePending ? 'Prijs en betaalafspraak bevestigen' : 'Betaalafspraak klaarzetten' : r.status === 'expired' ? netPaid(r) > 0 ? 'Late betaling · controleren' : 'Vervallen' : r.status === 'cancelled' ? 'Geannuleerd' : r.status === 'completed' ? 'Verkocht' : netPaid(r) > r.priceCents ? 'Te veel ontvangen' : netPaid(r) === r.priceCents ? r.fulfilment === 'pickup_arranged' ? 'Afhaling afgesproken' : 'Betaald · afhaling afspreken' : netPaid(r) > 0 ? 'Deels betaald' : Date.parse(r.deadline) < Date.now() ? 'Bank controleren' : 'Wacht op betaling';
function Field({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) { return <label className={`a-field ${wide ? 'wide' : ''}`}><span>{label}</span>{children}</label>; }
function LoginPasswordField() {
  const [visible, setVisible] = useState(false);
  const toggleLabel = visible ? 'Wachtwoord verbergen' : 'Wachtwoord tonen';
  return <div className="a-field a-login-password">
    <label htmlFor="owner-password">Je wachtwoord</label>
    <div className="a-password-input">
      <input id="owner-password" name="password" type={visible ? 'text' : 'password'} autoComplete="current-password" placeholder="Vul je eigenaarswachtwoord in" required maxLength={200} />
      <button type="button" className="a-password-toggle" aria-label={toggleLabel} aria-controls="owner-password" title={toggleLabel} onClick={() => setVisible(value => !value)}>
        {visible ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
      </button>
    </div>
  </div>;
}
function Empty({ title, children }: { title: string; children: ReactNode }) { return <div className="a-empty"><h3>{title}</h3><p>{children}</p></div>; }
function downloadFile(name: string, body: string, type = 'text/plain') { const url = URL.createObjectURL(new Blob([body], { type })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }

export function Admin() { return <ToastProvider><AdminWorkspace /></ToastProvider>; }

function AdminWorkspace() {
  const { notify, dismiss } = useToast();
  const download = (name: string, body: string, type = 'text/plain') => {
    try { downloadFile(name, body, type); notify({ id: 'download', tone: 'success', message: 'Download klaargezet.' }); }
    catch { notify({ id: 'download', tone: 'error', message: 'Download mislukt. Probeer opnieuw.' }); }
  };
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [configured, setConfigured] = useState(true);
  const [sessionError, setSessionError] = useState(false);
  const [expired, setExpired] = useState(false);
  const [sessionRevision, setSessionRevision] = useState(0);
  const [comparePlans, setComparePlans] = useState(false);
  useWorkspaceArrival(authenticated);
  const [store, setStore] = useState<AdminStore | null>(null);
  const latestItemCount = useRef(0);
  const savedIds = useRef(new Set<string>());
  const acceptItem = useCallback((item: Item) => {
    ++reloadVersion.current;
    invalidateStoreCache();
    storeLoaded.current = 0;
    savedIds.current.add(item.id);
    latestItemCount.current = savedIds.current.size;
    setStore(current => {
      if (!current) return current;
      const items = current.items.some(row => row.id === item.id)
        ? current.items.map(row => row.id === item.id ? item : row) : [item, ...current.items];
      return { ...current, items };
    });
  }, []);
  const [section, setSection] = useState<Section>('overview');
  const updatesState = useUpdates(authenticated);
  const hasNewUpdates = updatesState.updates.some(update => !updatesState.viewed.includes(update.id));
  const [hostingOverLimit, setHostingOverLimit] = useState(false);
  const [capacityBlock, setCapacityBlock] = useState<{ count: number; limit: number } | null>(null);
  const checkingCapacity = useRef(false);
  const [hostingPlan, setHostingPlan] = useState<HostingPlan|null>(null);
  const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [busy, setBusy] = useState(false); const [search, setSearch] = useState('');
  const clearError = () => { setError(''); dismiss('admin-action'); };
  const [editItem, setEditItem] = useState<Item | 'new' | null>(null); const [editCustomer, setEditCustomer] = useState<Customer | 'new' | null>(null); const [selectedReservation, setSelectedReservation] = useState<string | null>(null); const [selectedMail, setSelectedMail] = useState<string | null>(null);
  const [reservationFilter, setReservationFilter] = useState('active');
  const inventory = useRef(initialInventory());
  const [editorSession, setEditorSession] = useState(0);
  const leaveGuard = useRef<(() => Promise<boolean>) | null>(null);
  const registerLeave = useCallback((handler: (() => Promise<boolean>) | null) => { leaveGuard.current = handler; }, []);
  const [onlineAccount, setOnlineAccount] = useState(false);
  const [accountEmail, setAccountEmail] = useState('');
  const reloadVersion = useRef(0), storeLoaded = useRef(0);
  const acceptData = useCallback((data: AdminStore) => { savedIds.current = new Set(data.items.map((item: Item) => item.id)); latestItemCount.current = data.items.length; ++reloadVersion.current; invalidateStoreCache(); storeLoaded.current = Date.now(); setStore(data); }, []);
  const [salesOpen, setSalesOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  useEffect(() => { if (error) notify({ id: 'admin-action', tone: 'error', message: error }); }, [error, notify]);
  useEffect(() => { if (notice) notify({ id: 'admin-action', tone: 'success', message: notice }); }, [notice, notify]);
  const reload = useCallback(async () => {
    const request = ++reloadVersion.current, started = storeGeneration();
    try {
      const data: AdminStore = await api('/api/store');
      if (request !== reloadVersion.current || started !== storeGeneration()) return;
      storeLoaded.current = Date.now();
      savedIds.current = new Set(data.items.map(item => item.id));
      latestItemCount.current = data.items.length;
      setStore(data);
    } catch (e) {
      if (request !== reloadVersion.current) return;
      // Initial data may return before the session event listener mounts.
      if ((e as {status?: number}).status === 401) setExpired(true);
      else if (started === storeGeneration()) setError((e as Error).message);
    }
  }, []);
  const sessionRequest = useRef(0);
  const checkSession = useCallback(async () => {
    const request = ++sessionRequest.current;
    setSessionError(false);
    try {
      const session = await api('/api/session');
      if (request !== sessionRequest.current) return;
      setConfigured(session.configured);
      setOnlineAccount(!session.local);
      setAccountEmail(session.email || '');
      setAuthenticated(session.authenticated);
    } catch { if (request === sessionRequest.current) setSessionError(true); }
  }, []);
  useEffect(() => { void checkSession(); return () => { ++sessionRequest.current; }; }, [checkSession]);
  useEffect(() => {
    if (!authenticated) return;
    const renew = () => setExpired(true);
    window.addEventListener('admin-session-expired', renew);
    return () => window.removeEventListener('admin-session-expired', renew);
  }, [authenticated]);
  useEffect(() => { if (!authenticated || expired || busy || editItem || ['hosting', 'visitors', 'hearts', 'updates'].includes(section)) return; if (Date.now() - storeLoaded.current >= 60000) void reload(); return observeFreshness(reload, () => storeLoaded.current); }, [authenticated, expired, busy, editItem, editCustomer, reload, section]);
  const mutate = async (body: unknown, message = 'Opgeslagen.') => { ++reloadVersion.current; notify({ id: 'admin-action', tone: 'loading', message: 'Wijziging opslaan…' }); setBusy(true); setError(''); setNotice(''); try { acceptData(await api('/api/store', body)); setNotice(message); return true; } catch (e) {
      if ((e as {status?: number}).status === 409) await reload();
      if ((e as {status?: number}).status !== 401) setError((e as Error).message);
      else notify({ id: 'admin-action', tone: 'info', message: 'Log opnieuw in om je wijziging te bewaren.' });
      return false;
    } finally { setBusy(false); } };
  useEffect(()=>{if(!authenticated)return;const flush=()=>void flushAdminUsage();window.addEventListener('pagehide',flush);return()=>{window.removeEventListener('pagehide',flush);void flushAdminUsage();};},[authenticated]);
  const navigate = async (next: Section, canLeave?: () => boolean, plans = false) => { if (busy) return false; if (leaveGuard.current && !await leaveGuard.current()) return false; if (canLeave && !canLeave()) return false; dismiss('product-action'); trackAdminUsage(`nav_${next}` as UsageAction,next); setSection(next); setComparePlans(plans); setSearch(''); setNotificationsOpen(false);
    if (['reservations','hearts','customers','emails'].includes(next)) setSalesOpen(true);
    if (next === 'items' && section !== 'items') inventory.current = initialInventory();
     setEditItem(null); setEditCustomer(null); setSelectedReservation(null); setSelectedMail(null); clearError(); setNotice(''); window.scrollTo({ top: 0 }); return true; };
  const newProduct = async () => {
    trackAdminUsage('product_add',section);
    if (checkingCapacity.current) return;
    checkingCapacity.current = true;
    try {
      const report = await api('/api/admin/hosting?view=capacity');
      if (!Number.isSafeInteger(report.count) || report.count < 0 || !Number.isSafeInteger(report.limit) || report.limit <= 0) throw new Error('Je pakketlimiet kan nu niet worden gecontroleerd. Probeer opnieuw.');
      if (report.enforced !== false && report.count >= report.limit) { setCapacityBlock({ count: report.count, limit: report.limit }); void api('/api/admin/capacity-attempt', {}).catch(() => {}); return; }
      // Leaving can save a new draft and consume the last slot. Read the
      // synchronous save callback's count before replacing that editor.
      const countBeforeLeave = latestItemCount.current;
      if (await navigate('items', () => {
        const count = latestItemCount.current === countBeforeLeave ? report.count : Math.max(report.count, latestItemCount.current);
        if (report.enforced !== false && count >= report.limit) { setCapacityBlock({ count, limit: report.limit }); void api('/api/admin/capacity-attempt', {}).catch(() => {}); return false; }
        return true;
      })) { setEditorSession(n => n + 1); setEditItem('new'); }
    } catch (e) { notify({ id: 'capacity-check', tone: 'error', message: (e as Error).message }); }
    finally { checkingCapacity.current = false; }
  };
  const editProduct = async (item: Item) => { if (await navigate('items')) { trackAdminUsage('product_open','items'); setEditItem(item); } };
  const productFilter = async (filter: Filter) => { if (await navigate('items')) inventory.current = initialInventory(filter); };
  async function sell(product: Item, customerId: string) {
    const customer = store?.customers.find(c => c.id === customerId);
    if (busy || !customer || product.priceUnset || product.priceCents <= 0) return;
    const name = [product.productNumber, product.title].filter(Boolean).join(' · ');
    if (!window.confirm(`${money(product.priceCents)} ontvangen van ${customer.name} voor ${name} en het object meegegeven?`)) return;
    if (await mutate({ action: 'direct-sale', itemId: product.id, customerId, key: crypto.randomUUID(), version: product.version, expectedPrice: product.priceCents }, 'Directe verkoop geregistreerd.')) {
      leaveGuard.current = null; setEditItem(null);
    }
  }
  async function logout() {
    if (busy || (leaveGuard.current && !await leaveGuard.current())) return;
    try {
      await api('/api/session', undefined, 'DELETE');
      ++reloadVersion.current; storeLoaded.current = 0;
      setAuthenticated(false); setStore(null); setExpired(false); setEditCustomer(null); setEditItem(null);
      setSelectedReservation(null); setSelectedMail(null); setSection('overview'); setSearch(''); setNotificationsOpen(false);
      inventory.current = initialInventory();
      notify({ id: 'admin-action', tone: 'success', message: 'Je bent uitgelogd.' });
    } catch (e) { setError((e as Error).message); }
  }
  async function login(e: FormEvent<HTMLFormElement>) { e.preventDefault(); notify({ id: 'admin-action', tone: 'loading', message: 'Inloggen…' }); setBusy(true); setError(''); const form = new FormData(e.currentTarget); const password = form.get('password'); try { const session = await api('/api/session', { password, email: form.get('email'), remember: form.get('remember') === 'on' }); setAccountEmail(session.email || ''); setAuthenticated(true); notify({ id: 'admin-action', tone: 'success', message: 'Je bent ingelogd.' }); await reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  if (sessionError) return <div className="admin-shell a-loading"><p role="alert">Je aanmelding kon niet worden gecontroleerd. Controleer je verbinding.</p><button className="a-button" onClick={checkSession}>Opnieuw proberen</button></div>;
  if (authenticated === null) return <div className="admin-shell a-loading" role="status"><div className="a-loading-lines"><span /><span /><span /></div><p>Je werkruimte wordt klaargezet…</p></div>;
  if (!authenticated) return <div className="admin-shell a-login"><div className="a-login-content"><a className="a-wordmark" href="/"><b>LO</b>THUUS<span>VINTAGE</span></a><div className="a-login-form"><h1>Welkom in<br />je werkruimte.</h1><p>Een plek voor je vondsten, hun verhaal<br />en alles wat nog mag groeien.</p>{!configured ? <div className="a-setup"><h2>Je eerste keer hier</h2><p>Je werkruimte wordt nog ingericht. Probeer het straks opnieuw.</p><button onClick={() => location.reload()} className="a-button">Toegang opnieuw controleren<ArrowUpRight size={16} /></button></div> : <form onSubmit={login}>{onlineAccount && <Field label="Je e-mailadres"><input name="email" type="email" autoComplete="username" defaultValue="" required maxLength={180} /></Field>}<LoginPasswordField /><label className="a-login-remember"><input type="checkbox" name="remember" /><span>Onthoud mij</span></label><button className="a-button" disabled={busy}>{busy ? 'Je werkruimte openen…' : 'Werkruimte openen'}<ArrowUpRight size={17} /></button></form>}{error && <p className="a-error" role="alert">{error}</p>}<span className="a-login-private"><ShieldCheck size={15} />Alleen toegankelijk voor de eigenaar</span></div><a className="a-link" href="/"><ArrowLeft size={14} />Terug naar LOTHUUS</a></div><div className="a-login-art"><img src="/collection/K001/K001-01.webp" alt="Keramiek uit de LOTHUUS fotocollectie" /><div><span>Bijzondere objecten.</span><span>Met aandacht verzameld.</span></div></div></div>;
  const renewal = expired && <RenewSession email={accountEmail} online={onlineAccount} onRenew={async () => {
    clearError(); setSessionRevision(n => n + 1);
    storeLoaded.current = Date.now(); setExpired(false);
    void updatesState.reload(); await reload();
  }} />;
  if (!store) return <div className="admin-shell a-loading">{renewal}<p role="status">Gegevens laden…</p>{error && <><p role="alert">{error}</p><button className="a-button" onClick={reload}>Opnieuw proberen</button></>}</div>;
  const q = search.trim().toLocaleLowerCase('nl'); const match = (value: string) => value.toLocaleLowerCase('nl').includes(q);
  const customers = store.customers.filter(c => match(`${c.name} ${c.email} ${c.phone}`));
  const emails = store.emails.filter(m => match(`${m.subject} ${m.to}`));
  const notifications = (store.notifications || []).filter(n => !n.resolved);
  const unread = notifications.filter(n => !n.read).length;
  const active = store.reservations.filter(r => r.status === 'active');
  const currentCustomer = editCustomer && editCustomer !== 'new' ? store.customers.find(c => c.id === editCustomer.id) : undefined;
  const openReservation = async (id: string) => {
    if (await navigate('reservations')) setSelectedReservation(id);
  };
  const r = store.reservations.find(r => r.id === selectedReservation); const mail = store.emails.find(m => m.id === selectedMail);
  const filteredReservations = store.reservations.filter(r => (reservationFilter === 'all' || reservationFilter === 'overdue' && r.status === 'active' && Date.parse(r.deadline) < Date.now() && (r.paymentPending || netPaid(r) < r.priceCents) || reservationFilter === 'paid' && r.status === 'active' && !r.paymentPending && !r.pricePending && r.priceCents > 0 && netPaid(r) >= r.priceCents || r.status === reservationFilter) && match(`${r.title} ${r.reference} ${r.contact.name} ${r.contact.email}`));
  return <div className="admin-shell">{renewal}{capacityBlock && <CapacityDialog {...capacityBlock} onClose={() => setCapacityBlock(null)} onPlans={() => { trackAdminUsage('capacity_plans',section); setCapacityBlock(null); void navigate('hosting', undefined, true); }} />}<a className="a-skip" href="#admin-main">Naar inhoud</a>
    <aside className="a-sidebar"><div className="a-sidebar-brand"><a className="a-wordmark" href="/"><b>LO</b>THUUS<span>VINTAGE</span></a>{hostingPlan&&<span className="a-plan-label" aria-label={`Huidig pakket: ${PLANS[hostingPlan].name}`}>{PLANS[hostingPlan].name}</span>}</div><span className="a-sidebar-description">Jouw collectie, met aandacht.</span><button className="a-button a-sidebar-add" onClick={() => void newProduct()}><Plus size={16} />Product toevoegen</button><select className="a-mobile-section" aria-label="Onderdeel van de werkruimte" value={section} onChange={e => void navigate(e.target.value as Section)}>
        <option value="overview">Overzicht</option><option value="items">Producten</option>
        <optgroup label="Verkoop">{(['reservations', 'hearts', 'customers', 'emails'] as const).map(key => <option value={key} key={key}>{names[key]}</option>)}</optgroup>
        {(['visitors', 'updates', 'hosting', 'settings'] as const).map(key => <option value={key} key={key}>{names[key]}{key === 'updates' && hasNewUpdates ? ' · Nieuw' : ''}</option>)}
      </select>
      <nav aria-label="Beheernavigatie">{([{ key: 'overview', icon: LayoutDashboard }, { key: 'items', icon: Package }] as const).map(({ key, icon: Icon }) => <button key={key} aria-current={section === key ? 'page' : undefined} onClick={() => void navigate(key)}><Icon size={18} strokeWidth={1.6} /><span>{names[key]}</span>{key === 'items' && <small>{store.items.filter(i => i.publication !== 'archived').length}</small>}</button>)}<button className="a-sales-toggle" aria-expanded={salesOpen} onClick={() => setSalesOpen(!salesOpen)}><ShoppingBag size={18} strokeWidth={1.6} /><span>Verkoop</span><ChevronDown size={15} className={salesOpen ? 'is-open' : ''} /></button>{salesOpen && <div className="a-sales-nav">{([{ key: 'reservations', icon: ShoppingBag }, { key: 'hearts', icon: Heart }, { key: 'customers', icon: Users }, { key: 'emails', icon: Mail }] as const).map(({ key, icon: Icon }) => <button key={key} aria-current={section === key ? 'page' : undefined} onClick={() => void navigate(key)}><Icon size={16} strokeWidth={1.6} /><span>{names[key]}</span>{key === 'reservations' && active.length > 0 && <small>{active.length}</small>}</button>)}</div>}<button aria-current={section === 'visitors' ? 'page' : undefined} onClick={() => void navigate('visitors')}><BarChart3 size={18} strokeWidth={1.6} /><span>Bezoekers</span></button><button aria-current={section === 'updates' ? 'page' : undefined} onClick={() => void navigate('updates')}><Newspaper size={18} strokeWidth={1.6} aria-hidden="true" /><span>Updates</span>{hasNewUpdates && <small className="au-new" title="Nieuw sinds je vorige bezoek aan Updates">Nieuw</small>}</button><button aria-current={section === 'hosting' ? 'page' : undefined} aria-label={hostingOverLimit ? 'Hosting & capaciteit — pakketlimiet overschreden' : undefined} onClick={() => void navigate('hosting')}><ShieldCheck size={18} strokeWidth={1.6} aria-hidden="true" className={hostingOverLimit ? 'a-hosting-attention a-hosting-pulse' : undefined} /><span>Hosting & capaciteit</span></button><button aria-current={section === 'settings' ? 'page' : undefined} onClick={() => void navigate('settings')}><Settings2 size={18} strokeWidth={1.6} /><span>Instellingen</span></button></nav><div className="a-sidebar-bottom"><div className="a-owner"><span>LO</span><div><strong>LOTHUUS</strong><small>Privéwerkruimte</small></div></div><a href="/" target="_blank" rel="noreferrer">Bekijk de website<ArrowUpRight size={15} /></a><button onClick={logout} disabled={busy}>Uitloggen<LogOut size={15} /></button></div></aside>
    <main id="admin-main" tabIndex={-1} className={`a-main ${editItem ? 'a-main-editing' : ''}`}><div className="a-local"><span><span className="a-breadcrumb-root">Werkruimte</span><ChevronRight size={13} />{names[section]}{editItem && <><ChevronRight size={13} />{editItem === 'new' ? 'Nieuw product' : 'Bewerken'}</>}</span><span><ShieldCheck size={14} />Alleen voor jou</span></div>
      <header className={`a-header ${section === 'visitors' ? 'av-admin-header' : ''}`}><div><h1>{editItem ? editItem === 'new' ? 'Een nieuw product' : 'Je product bewerken' : editCustomer ? editCustomer === 'new' ? 'Nieuwe klant' : currentCustomer?.name || editCustomer.name : r ? r.reference : mail ? 'E-mailbericht' : section === 'overview' ? store.items.length ? 'Overzicht' : 'Welkom in je werkruimte, Katrien.' : section === 'items' ? 'Je collectie' : section === 'hearts' ? 'Interesse in je collectie' : section === 'updates' ? 'Nieuw voor jou' : names[section]}</h1>{!(store.items.length && (section === 'overview' || section === 'items')) && <p>{editItem ? 'Alles krijgt op zijn eigen tempo vorm. Je wijzigingen worden automatisch bewaard.' : section === 'overview' ? 'Een overzichtelijke plek voor alles wat je verzamelt.' : section === 'items' ? 'Van eerste vondst tot een nieuw thuis. Alles op zijn plek.' : section === 'hearts' ? 'Bekijk welke objecten bezoekers bewaren. De telling gebeurt per browser, zonder namen of contactgegevens.' : section === 'visitors' ? 'Zie in één oogopslag hoe je website wordt bezocht.' : section === 'updates' ? 'Hier lees je wat er aan je website en werkruimte is verbeterd.' : section === 'hosting' ? 'Beheer de capaciteit, opslag en het dataverkeer van je website.' : section === 'customers' ? 'De mensen achter je collectie.' : section === 'emails' ? 'Volg de e-mails bij bestellingen op.' : section === 'settings' ? 'De praktische afspraken achter je collectie.' : 'Van reservering tot overdracht.'}</p>}</div>
      {section === 'visitors' ? <div id="av-header-target" /> : <button className="a-secondary a-notification-toggle" aria-label={unread ? `Meldingen (${unread} nieuw)` : `Meldingen (${notifications.length})`} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen(!notificationsOpen)}><Bell size={17} />{unread > 0 && <b className="a-mobile-unread">{unread}</b>}<span>Meldingen{unread > 0 ? ` (${unread} nieuw)` : notifications.length > 0 ? ` (${notifications.length})` : ''}</span></button>}
      {section !== 'visitors' && !editItem && !editCustomer && !r && !mail && <div className="a-header-actions">{(section === 'items' || (section === 'overview' && store.items.length > 0)) && <button className="a-button a-header-add"  onClick={() => void newProduct()}><Plus size={16} />Product toevoegen</button>}{section === 'customers' && <><button className="a-secondary" disabled={!customers.length} onClick={() => { const cell = (v: string) => `"${(/^[=+@\-\t\r]/.test(v) ? "'" : '') + v.replaceAll('"', '""')}"`; download('lothuus-klanten.csv', '\uFEFF' + [['Naam', 'E-mail', 'Telefoon', 'Contactvoorkeur', 'Aankopen', 'Ontvangen EUR'], ...customers.map(c => [c.name, c.email, c.phone, c.channel, String(store.reservations.filter(r => r.customerId === c.id && r.status === 'completed').length), String(store.reservations.filter(r => r.customerId === c.id).reduce((sum, r) => sum + netPaid(r), 0) / 100)])].map(row => row.map(cell).join(';')).join('\r\n'), 'text/csv;charset=utf-8'); }}><Download size={15} />Exporteren ({customers.length})</button><button className="a-button" onClick={() => setEditCustomer('new')}><Plus size={16} />Klant toevoegen</button></>}</div>}</header>
      <CapacityNotice count={store.items.length} onCapacity={() => void navigate('hosting', undefined, true)} onOverLimitChange={setHostingOverLimit} onPlanChange={setHostingPlan} />
      {notificationsOpen && <section className="a-notifications" aria-label="Meldingen"><div className="a-section-heading"><h2>Op te volgen</h2><button className="a-link" onClick={() => setNotificationsOpen(false)}>Sluiten<X size={16} /></button></div>{notifications.length ? <ul>{notifications.map(n => <li key={n.id} className={n.read ? '' : 'is-unread'}><div><button className="a-row-link" onClick={async () => { if (await navigate('reservations')) { setSelectedReservation(n.reservationId); setSalesOpen(true); setNotificationsOpen(false); void mutate({ action: 'read-notification', id: n.id }, 'Bestelling geopend.'); } }}><strong>{n.text}</strong><small>{dateTime(n.createdAt)}{!n.read && ' · Nieuw'}</small></button></div><button className="a-secondary" disabled={busy} onClick={() => void mutate({ action: 'resolve-notification', id: n.id }, 'Melding afgehandeld.')}><Check size={15} />Afgehandeld</button></li>)}</ul> : <p className="a-subtle">Alles is bijgewerkt. Nieuwe bestellingen verschijnen hier automatisch.</p>}</section>}
      {error && <div className="a-error" role="alert">{error}<button onClick={() => { setError(''); void reload(); }}>Gegevens vernieuwen</button></div>}
      {section === 'visitors' && <Visitors key={sessionRevision} />}
      {section === 'hosting' && <Hosting key={sessionRevision} comparePlans={comparePlans} />}
      {section === 'updates' && <Updates state={updatesState} onNavigate={target => { void navigate(target).then(opened => { if (opened && target === 'hearts') setSalesOpen(true); }); }} />}
      {section === 'hearts' && <Hearts key={sessionRevision} items={store.items} onEdit={item => void editProduct(item)} />}
      {section === 'overview' && <WorkspaceOverview onReservation={openReservation} showTasks={!notificationsOpen} updates={<LatestUpdate state={updatesState} onOpen={() => void navigate('updates')} />} store={store} onNew={() => void newProduct()} onEdit={item => void editProduct(item)} onProducts={filter => void productFilter(filter)} />}
      {section === 'items' && (editItem ? <ProductEditor key={`${editItem === 'new' ? 'new' : editItem.id}-${editorSession}`} item={editItem === 'new' ? undefined : editItem} store={store} onDirect={sell} onItemSaved={acceptItem} onData={acceptData} accountEmail={accountEmail} registerLeave={registerLeave} onBack={() => void navigate('items')} onNext={() => { void newProduct(); }} /> : <Inventory store={store} context={inventory} onNew={() => void newProduct()} onEdit={item => void editProduct(item)} />)}
      {section === 'reservations' && (r ? <ReservationDetail key={r.id} reservation={r} busy={busy} onBack={() => setSelectedReservation(null)} onCustomer={() => { const c = store.customers.find(c => c.id === r.customerId); if (c) void navigate('customers').then(opened => { if (opened) setEditCustomer(c); }); }} mutate={mutate} /> : <><Toolbar search={search} setSearch={setSearch} placeholder="Zoek op object, klant of referentie…"><select aria-label="Reserveringen filteren" value={reservationFilter} onChange={e => setReservationFilter(e.target.value)}><option value="active">Actief</option><option value="overdue">Bank controleren</option><option value="paid">Betaald, nog over te dragen</option><option value="completed">Verkocht</option><option value="expired">Vervallen / late betaling</option><option value="cancelled">Geannuleerd</option><option value="all">Alle bestellingen</option></select><button className="a-secondary" onClick={reload}>Vernieuwen</button></Toolbar>{filteredReservations.length ? <ReservationTable rows={filteredReservations} onOpen={setSelectedReservation} /> : <Empty title="Geen bestellingen in deze weergave.">Kies een ander filter of wacht op je eerste bestelling.</Empty>}</>)}
      {section === 'customers' && (editCustomer ? <CustomerEditor onResolve={clearError} key={editCustomer === 'new' ? 'new' : editCustomer.id} customer={currentCustomer || (editCustomer === 'new' ? undefined : editCustomer)} registerLeave={registerLeave} reservations={store.reservations} customers={store.customers} onMerge={async (sourceId, targetId, sourceVersion, targetVersion) => { if (window.confirm('Deze klantfiche samenvoegen met de gekozen klant? Aankopen, reserveringen en notities blijven bewaard.')) { if (await mutate({ action: 'merge-customers', sourceId, targetId, sourceVersion, targetVersion }, 'Klantfiches samengevoegd.')) setEditCustomer(null); } }} busy={busy} onBack={async () => { if (!leaveGuard.current || await leaveGuard.current()) setEditCustomer(null); }} onSave={async customer => {
        const saved = await mutate({ action: 'save-customer', customer }, 'Klant opgeslagen.');
        if (saved) setEditCustomer(null);
        return saved;
      }} onReservation={openReservation} /> : <><Toolbar search={search} setSearch={setSearch} placeholder="Zoek op naam, e-mail of telefoon…" />{customers.length ? <div className="a-table-wrap"><table className="a-records a-customers"><thead><tr><th>Klant</th><th>Contact</th><th>Aankopen</th><th><span className="sr-only">Openen</span></th></tr></thead><tbody>{customers.map(c => <tr key={c.id}><td><strong>{c.name}</strong></td><td><span>{c.email}</span><small>{c.phone || 'Geen telefoon opgegeven'}</small></td><td><span className="a-mobile-label">Aankopen · </span>{store.reservations.filter(r => r.customerId === c.id && r.status === 'completed').length}</td><td><button className="a-link" onClick={() => setEditCustomer(c)} aria-label={`Klant bekijken · ${c.name}`}><span>Klant bekijken</span><ArrowUpRight size={15} /></button></td></tr>)}</tbody></table></div> : q ? <NoResults subject="klanten" clear={() => setSearch('')} /> : <Empty title="Leer je klanten kennen.">Een reservering maakt automatisch een klantfiche aan. Je kunt ook zelf klanten toevoegen.</Empty>}</>)}
      {section === 'emails' && (mail ? <><button className="a-back" onClick={() => setSelectedMail(null)}><ArrowLeft size={15} />Terug naar uitbox</button><div className="a-mail"><dl><div><dt>Aan</dt><dd>{mail.to}</dd></div><div><dt>Onderwerp</dt><dd>{mail.subject}</dd></div><div><dt>Status</dt><dd>{mailStatus[mail.status]}</dd></div></dl><pre>{mail.body}</pre><button className="a-secondary" onClick={() => download(`${mail.id}.txt`, mail.body)}><Download size={15} />Bericht downloaden</button></div></> : <><div className="a-info">Bekijk welke berichten klaarstaan, zijn aangeboden voor bezorging of aandacht nodig hebben.</div><Toolbar search={search} setSearch={setSearch} placeholder="Zoek op ontvanger of onderwerp…" />{emails.length ? <div className="a-table-wrap"><table className="a-records a-emails"><thead><tr><th>Bericht</th><th>Ontvanger</th><th>Aangemaakt</th><th>Status</th></tr></thead><tbody>{emails.map(m => <tr key={m.id}><td><button className="a-link" onClick={() => setSelectedMail(m.id)}>{m.subject}<ArrowUpRight size={15} /></button></td><td>{m.to || 'Katrien · e-mailadres nog in te stellen'}</td><td>{dateTime(m.createdAt)}</td><td>{mailStatus[m.status]}</td></tr>)}</tbody></table></div> : q ? <NoResults subject="berichten" clear={() => setSearch('')} /> : <Empty title="Nog geen berichten.">Bij een nieuwe bestelling vind je hier de bevestiging voor de klant en de melding voor jou.</Empty>}</>)}
      {section === 'settings' && <><p className="a-info">Belangrijke opgeslagen handelingen en het gebruik van beheeronderdelen, pakketten en verbruik worden geregistreerd voor technisch beheer en ondersteuning. Formulierinhoud en wachtwoorden worden niet als klikgegevens vastgelegd.</p><AccountSettings online={onlineAccount} email={accountEmail} /><SettingsEditor onResolve={clearError} registerLeave={registerLeave} settings={store.settings} version={store.settingsVersion} busy={busy} onSave={(settings, version) => mutate({ action: 'save-settings', settings, version }, 'Instellingen opgeslagen.')} onExport={() => download(`lothuus-export-${new Date().toISOString().slice(0,10)}.json`, JSON.stringify(store, null, 2), 'application/json')} /></>}
    </main>
  </div>;
}
function Toolbar({ search, setSearch, placeholder, children }: { search: string; setSearch: (v: string) => void; placeholder: string; children?: ReactNode }) { return <div className="a-toolbar"><label className="a-search"><Search size={17} /><input aria-label={placeholder} placeholder={placeholder} value={search} onChange={e => setSearch(e.target.value)} type="search" /></label>{children}</div>; }
function RenewSession({ email, online, onRenew }: { email: string; online: boolean; onRenew: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      await api('/api/session', { email: data.get('email') || email, password: data.get('password') });
      await onRenew();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <Dialog title="Je sessie is verlopen" className="a-renew-session" dismissible={false} onClose={() => {}}>
    <h2>Je sessie is verlopen</h2>
    <p>Log opnieuw in om hier verder te werken. Controleer en bewaar daarna je invoer.</p>
    <form onSubmit={submit}>
      {online && <Field label="E-mailadres"><input name="email" type="email" autoComplete="username" required defaultValue={email} readOnly={!!email} /></Field>}
      <LoginPasswordField />
      {error && <p className="a-error" role="alert">{error}</p>}
      <button className="a-button" disabled={busy}>{busy ? 'Inloggen…' : 'Opnieuw inloggen'}</button>
      <a className="a-link" href="/">Terug naar LOTHUUS</a>
    </form>
  </Dialog>;
}

function NoResults({subject, clear}: {subject: string; clear: () => void}) {
  return <Empty title={`Geen ${subject} gevonden`}><button className="a-link" onClick={clear}>Zoekopdracht wissen <X size={15}/></button></Empty>;
}

function ReservationTable({ rows, onOpen }: { rows: R[]; onOpen: (id: string) => void }) {
  return <div className="a-table-wrap"><table className="a-records a-orders">
    <thead><tr><th>Bestelling / referentie</th><th>Klant</th><th>Status</th><th>Bedrag</th><th>Datum / betaaltermijn</th></tr></thead>
    <tbody>{rows.map(r => {
      const lines = reservationLines(r);
      const status = labelStatus(r);
      const urgent = r.status === 'active' && (r.paymentPending || netPaid(r) < r.priceCents) && Date.parse(r.deadline) - Date.now() <= 86400000;
      return <tr key={r.id}>
        <td className="a-order-reference">
          <button className="a-row-link" onClick={() => onOpen(r.id)}>
            <strong>{lines[0]?.title || r.title}{lines.length > 1 && ` + ${lines.length - 1} andere`}</strong>
            <small>{r.reference} · {lines.length} {lines.length === 1 ? 'object' : 'objecten'}</small>
          </button>
        </td>
        <td className="a-order-customer">{r.contact.name}</td>
        <td className="a-order-status"><span className={`a-status ${urgent ? 'review' : ''}`}>{status}</span></td>
        <td className="a-order-amount">{orderAmount(r)}</td>
        <td className={`a-order-date ${urgent ? 'is-urgent' : ''}`}>{urgent && 'Betaaltermijn · '}{dateTime(r.status === 'completed' ? r.completedAt || r.createdAt : r.deadline)}</td>
      </tr>;
    })}</tbody>
  </table></div>;
}

function CustomerEditor({ customer, reservations, customers, onMerge, busy, onBack, onSave, onReservation, registerLeave, onResolve }: {
  customer?: Customer; reservations: R[]; customers: Customer[];
  onMerge: (sourceId: string, targetId: string, sourceVersion: number, targetVersion: number) => Promise<void>;
  busy: boolean; onBack: () => void; onSave: (value: unknown) => Promise<boolean>;
  onReservation: (id: string) => void; registerLeave: RegisterLeave; onResolve: () => void;
}) {
  const merged = Boolean(customer && !customers.some(c => c.id === customer.id));
  const editor = useVersionedForm({
    name: customer?.name ?? '', email: customer?.email ?? '', phone: customer?.phone ?? '',
    channel: customer?.channel ?? 'email', notes: customer?.notes ?? '',
  }, customer?.version ?? 1, registerLeave, (fields, version) =>
    merged ? Promise.resolve(false) : onSave({ ...fields, ...(customer && { id: customer.id, version }) }), onResolve);
  const { fields } = editor;
  const [mergeId, setMergeId] = useState('');
  const history = reservations.filter(r => r.customerId === customer?.id);
  return <><button className="a-back" onClick={onBack}><ArrowLeft size={15} />Terug naar klanten</button><div className="a-editor"><form key={editor.formKey} {...editor.formProps}>{merged ? <p className="a-info" role="alert">Deze klantfiche is elders samengevoegd. Kopieer eventuele wijzigingen en open de overgebleven fiche via Klanten.</p> : editor.notice}<fieldset className="a-edit-fields" disabled={busy || editor.disabled}><section className="a-form-section"><h2>Contactgegevens</h2><div className="a-form-grid"><Field label="Naam" wide><input readOnly={merged} name="name" defaultValue={String(fields.name)} required minLength={2} maxLength={120} /></Field><Field label="E-mailadres"><input readOnly={merged} name="email" type="email" defaultValue={String(fields.email)} required maxLength={180} /></Field><Field label="Telefoon"><input readOnly={merged} name="phone" type="tel" defaultValue={String(fields.phone)} maxLength={40} /></Field><Field label="Contactvoorkeur"><select disabled={merged} name="channel" defaultValue={String(fields.channel)}><option value="email">E-mail</option><option value="phone">Telefoon</option><option value="whatsapp">WhatsApp</option></select></Field><Field label="Privénotities" wide><textarea readOnly={merged} name="notes" rows={5} maxLength={6000} defaultValue={String(fields.notes)} /></Field></div><button className="a-button a-fit" disabled={busy || merged}>{busy ? 'Opslaan…' : 'Klant opslaan'}<Check size={16} /></button></section></fieldset></form>{!merged && <aside className="a-editor-aside"><h2>Neem contact op</h2>{customer ? <div className="a-contact-links"><a href={`mailto:${customer.email}`}>E-mail sturen<ArrowUpRight size={16} /></a>{customer.phone && <a href={`tel:${customer.phone.replace(/[^+\d]/g, '')}`}>Bellen<ArrowUpRight size={16} /></a>}{customer.phone && customer.channel === 'whatsapp' && <a target="_blank" rel="noreferrer" href={`https://wa.me/${customer.phone.replace(/\D/g, '')}`}>WhatsApp openen<ArrowUpRight size={16} /></a>}<p>{history.filter(r => r.status === 'completed').length} afgeronde aankopen<br />{money(history.reduce((sum, r) => sum + netPaid(r), 0))} ontvangen</p></div> : <p>Sla eerst de klant op om contactacties te gebruiken.</p>}</aside>}</div>{customer && !merged && <><div className="a-section-heading"><h2>Aankopen en reserveringen</h2></div>{history.length ? <ReservationTable rows={history} onOpen={onReservation} /> : <Empty title="Nog geen geschiedenis.">Nieuwe reserveringen en directe verkopen worden hier bewaard.</Empty>}<section className="a-form-section a-direct"><h2>Dubbele klantfiche?</h2><p>Voeg deze fiche samen met een bestaande klant. De contactgegevens van de gekozen klant blijven leidend.</p>{editor.dirty && <p>Bewaar je wijzigingen vóór het samenvoegen.</p>}<div className="a-actions"><select aria-label="Samenvoegen met klant" value={mergeId} onChange={e => setMergeId(e.target.value)}><option value="">Kies de te behouden klant</option>{customers.filter(c => c.id !== customer.id).map(c => <option key={c.id} value={c.id}>{c.name} · {c.email}</option>)}</select><button className="a-secondary" disabled={busy || !mergeId || editor.dirty} onClick={() => {
      const target = customers.find(c => c.id === mergeId);
      if (target) void onMerge(customer.id, mergeId, customer.version ?? 1, target.version ?? 1);
    }}>Klantfiches samenvoegen</button></div></section></>}</>;
}
function ReservationDetail({ reservation: r, busy, onBack, onCustomer, mutate }: { reservation: R; busy: boolean; onBack: () => void; onCustomer: () => void; mutate: (body: unknown, message?: string) => Promise<boolean> }) {
  const collectBy = pickupDeadline(r);
  const [paymentKey, setPaymentKey] = useState(() => crypto.randomUUID());
  const action = (operation: string, extra = {}) => mutate({ action: 'reservation', id: r.id, version: r.version, operation, ...extra });
  const today = belgianCalendarDate(new Date());
  const [day, setDay] = useState(today);
  const [paymentType, setPaymentType] = useState(r.status === 'active' || r.status === 'expired' ? 'receipt' : 'refund');
  const [paymentError, setPaymentError] = useState('');
  const boundary = paymentType === 'receipt' && day === belgianCalendarDate(new Date(r.deadline));
  async function payment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const date = belgianInstant(day, boundary ? String(f.get('time') || '') : '00:00');
    if (!date) { setPaymentError('Controleer de Belgische datum en tijd. Bij de uurwisseling kan een tijdstip ontbreken of twee keer voorkomen.'); return; }
    if (Date.parse(date) > Date.now()) { setPaymentError('Kies een tijdstip dat al voorbij is.'); return; }
    setPaymentError('');
    if (await mutate({ action: 'payment', id: r.id, version: r.version, key: paymentKey, type: paymentType,
      amountCents: Math.round(Number(f.get('amount')) * 100), date, dateOnly: !boundary, note: f.get('note') }, 'Betaling geregistreerd.')) {
      setPaymentKey(crypto.randomUUID()); form.reset(); setDay(today);
    }
  }
  return <><button className="a-back" onClick={onBack}><ArrowLeft size={15} />Terug naar bestellingen</button><div className="a-editor"><div><section className="a-form-section"><div className="a-section-heading"><h2>{r.title}</h2><span className="a-status">{labelStatus(r)}</span></div><ul className="a-order-lines">{reservationLines(r).map(line => <li key={line.itemId}>{line.image && <img src={line.image} alt="" width={56} height={64} />}<span><strong>{line.title}</strong><small>{line.productNumber}</small></span><strong>{line.pricePending ? 'Prijs te bevestigen' : money(line.priceCents)}</strong></li>)}</ul><dl className="a-facts"><div><dt>Afgesproken prijs</dt><dd>{orderAmount(r)}</dd></div><div><dt>Ontvangen saldo</dt><dd>{money(netPaid(r))}</dd></div><div><dt>Nog te ontvangen</dt><dd>{r.pricePending ? 'Na prijsbevestiging' : money(Math.max(0, r.priceCents - netPaid(r)))}</dd></div>{netPaid(r) > r.priceCents && <div><dt>Terug te betalen</dt><dd>{money(netPaid(r) - r.priceCents)}</dd></div>}<div><dt>{r.paymentPending ? 'Tijdelijk gereserveerd tot' : 'Betaaltermijn'}</dt><dd>{dateTime(r.deadline)}</dd></div>{r.completedAt && <div><dt>Verkocht op</dt><dd>{dateTime(r.completedAt)}</dd></div>}{collectBy && <div><dt>Ophalen uiterlijk</dt><dd>{pickupDateLabel(collectBy)}</dd></div>}<div><dt>Ophalen</dt><dd>{({ not_arranged: 'Nog af te spreken', pickup_arranged: 'Afgesproken', fulfilled: 'Overgedragen' })[r.fulfilment]}</dd></div><div><dt>Aangemaakt</dt><dd>{dateTime(r.createdAt)}</dd></div></dl>{r.message && <blockquote>{r.message}</blockquote>}<details><summary>Betaalinstructies bij reservering</summary><p>{r.bank.beneficiary}<br />{r.bank.iban}<br />Mededeling: {r.reference}<br />{r.bank.instructions}</p></details></section>
    {!r.paymentPending && !r.pricePending && (r.status === 'active' || r.status === 'expired' || netPaid(r) > 0) && <section className="a-form-section"><h2>Betaling registreren</h2><p className="a-subtle">Controleer je bankrekening. Deze registratie verplaatst geen geld. {r.status === 'expired' && 'Deze bestelling is vervallen. Geef de werkelijke ontvangstdatum op. Alleen bij tijdige volledige betaling en nog beschikbare objecten kan de bestelling worden hersteld.'}</p><form key={paymentKey} onSubmit={payment} className="a-form-grid">{paymentError && <p className="a-error" role="alert">{paymentError}</p>}<Field label="Soort"><select name="type" value={paymentType} onChange={e => setPaymentType(e.target.value)}><option value="receipt" disabled={r.status !== 'active' && r.status !== 'expired'}>Ontvangen betaling</option><option value="refund">Terugbetaling / correctie</option></select></Field><Field label="Bedrag (€)"><input name="amount" type="number" step="0.01" min="0.01" required defaultValue={Math.max(0, r.priceCents - netPaid(r)) / 100 || ''} /></Field><Field label="Ontvangen / terugbetaald op"><input name="date" type="date" required max={today} value={day} onChange={e => setDay(e.target.value)} /></Field>
        {boundary && <Field label="Ontvangen om (Belgische tijd)"><input name="time" type="time" required step={1} aria-describedby="a-payment-time" /><small id="a-payment-time">Op de uiterste betaaldag telt ook het tijdstip dat je bank vermeldt.</small></Field>}<Field label="Notitie / bankreferentie"><input name="note" maxLength={1000} /></Field><button className="a-button a-fit" disabled={busy}>{r.status === 'active' && netPaid(r) === 0 ? 'Betaling bevestigen' : 'Registreren'}<Check size={16} /></button></form></section>}
    {r.status === 'active' && r.paymentPending && <section className="a-form-section"><h2>Betaalafspraak klaarzetten</h2><p>De klant heeft zijn selectie bevestigd en zijn e-mailadres achtergelaten. Bevestig de prijzen en vul bij Instellingen het rekeningnummer in. De betaaltermijn begint pas wanneer je deze afspraak klaarzet.</p><p className="a-subtle">De instructies verschijnen op de privélink van de klant. De uitbox toont de verzendstatus.</p><form className="a-form-grid" onSubmit={async e => { e.preventDefault(); const f = new FormData(e.currentTarget); await mutate({ action: 'prepare-payment', id: r.id, version: r.version, prices: reservationLines(r).map((line, index) => ({ itemId: line.itemId, priceCents: Math.round(Number(f.get(`price-${index}`)) * 100) })) }, 'Betaalafspraak klaargezet. De klant kan de instructies bekijken via de privélink.'); }}>{reservationLines(r).map((line, index) => <Field key={line.itemId} label={`Prijs ${line.productNumber || line.title} (€)`}><input name={`price-${index}`} type="number" min="0.01" max="1000000" step="0.01" required defaultValue={line.pricePending ? '' : line.priceCents / 100} /></Field>)}<button className="a-button a-fit" disabled={busy}>Prijs en betaalafspraak bevestigen<Check size={16} /></button></form></section>}
    <section className="a-form-section"><h2>Betalingshistorie</h2>{r.payments.length ? <ul className="a-timeline">{r.payments.map(p => <li key={p.id}><strong>{p.type === 'receipt' ? 'Ontvangen' : 'Terugbetaald'} · {money(p.amountCents)}</strong><span>{p.dateOnly ? pickupDateLabel(belgianCalendarDate(new Date(p.date))) : dateTime(p.date)}{p.note && ` · ${p.note}`}</span></li>)}</ul> : <p className="a-subtle">Nog geen betaling geregistreerd.</p>}</section><section className="a-form-section"><h2>Tijdlijn</h2><ul className="a-timeline">{[...r.events].reverse().map((event, i) => <li key={`${event.at}-${i}`}><span>{dateTime(event.at)}</span><p>{event.text}</p></li>)}</ul></section></div>
    <aside className="a-editor-aside"><h2>{r.contact.name}</h2><a className="a-link" href={`mailto:${r.contact.email}`}>{r.contact.email}<ArrowUpRight size={14} /></a>{r.status === 'active' && collectBy && <p><a className="a-link" href={`mailto:${r.contact.email}?subject=${encodeURIComponent(`Je aankoop bij LOTHUUS — ${r.reference}`)}&body=${encodeURIComponent(`Dag ${r.contact.name},\n\nJe betaling is goed aangekomen. Je objecten staan klaar in LOTHUUS. Laat je me weten op welke datum en welk uur je ze graag komt ophalen? Dat kan tot en met ${pickupDateLabel(collectBy)}.\n\nGroetjes,\nKatrien`)}`}>Open afhaalmail aan klant<ArrowUpRight size={14} /></a></p>}{r.contact.phone && <p><a href={`tel:${r.contact.phone.replace(/[^+\d]/g, '')}`}>{r.contact.phone}</a></p>}<p>Contactvoorkeur: {({ email: 'e-mail', phone: 'telefoon', whatsapp: 'WhatsApp' })[r.contact.channel]}</p><button className="a-secondary" onClick={onCustomer}>Klantfiche openen<ArrowUpRight size={15} /></button><details><summary>Contact corrigeren</summary><form className="a-contact-correction" onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget); void mutate({ action: "correct-contact", id: r.id, version: r.version, contact: { name: f.get("name"), email: f.get("email"), phone: f.get("phone"), channel: f.get("channel") } }, "Contactgegevens gecorrigeerd."); }}><Field label="Naam"><input name="name" defaultValue={r.contact.name} required minLength={2} maxLength={120} /></Field><Field label="E-mail"><input name="email" type="email" defaultValue={r.contact.email} required maxLength={180} /></Field><Field label="Telefoon"><input name="phone" defaultValue={r.contact.phone} maxLength={40} /></Field><Field label="Contactvoorkeur"><select name="channel" defaultValue={r.contact.channel}><option value="email">E-mail</option><option value="phone">Telefoon</option><option value="whatsapp">WhatsApp</option></select></Field><p>Deze correctie geldt alleen voor deze bestelling. Bij een ander e-mailadres vervalt de oude privélink. Voor actieve webbestellingen wordt een nieuwe mail klaargezet.</p><button className="a-secondary" disabled={busy}>Contact opslaan</button></form></details>{r.status === 'active' && <><hr /><h2>Volgende stap</h2><div className="a-stacked"><button className="a-button" disabled={busy || r.paymentPending || r.pricePending || r.priceCents <= 0 || netPaid(r) !== r.priceCents} onClick={() => { if (confirm('Is de volledige betaling ontvangen en het object overgedragen?')) void action('complete'); }}>Verkoop afronden<Check size={16} /></button><button className="a-secondary" disabled={busy || r.fulfilment === 'pickup_arranged' || (r.paymentPending || netPaid(r) < r.priceCents)} onClick={() => void action('pickup')}>Ophalen afgesproken</button><button className="a-secondary" disabled={busy || r.paymentPending || netPaid(r) >= r.priceCents || Date.parse(r.deadline) <= Date.now()} onClick={() => void action('resend')}>Betaalinstructies opnieuw klaarzetten</button>
    {!r.paymentPending && netPaid(r) < r.priceCents && Date.parse(r.deadline) <= Date.now() && <p>Controleer je bank en verleng zo nodig eerst de betaaltermijn.</p>}</div><form className="a-extension" onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget); void action('extend', { deadline: belgianInstant(String(f.get('deadline')), '18:00') }); }}><Field label="Nieuwe betaaltermijn (18 uur Belgische tijd)"><input name="deadline" type="date" required min={belgianCalendarDate(new Date(Math.max(Date.now(), Date.parse(r.deadline)) + 86400000))} /></Field><button className="a-secondary" disabled={busy}>Termijn verlengen</button></form><button className="a-danger" disabled={busy || netPaid(r) !== 0} onClick={() => { if (confirm('Heb je gecontroleerd dat er geen bankoverschrijving onderweg is? Het object wordt weer beschikbaar.')) void action('cancel'); }}>Annuleren en object vrijgeven</button>{netPaid(r) !== 0 && <p className="a-subtle">Voor vrijgave moet het ontvangen saldo volledig terugbetaald zijn.</p>}</>}</aside></div></>;
}
// Only adjust the known sentence at the start. Preserve all free-form additions.
function updateDeadlineText(text: string, previous: number, days: number) {
  if (previous === days) return text;
  const sentence = (n: number) => `De objecten zijn ${n === 1 ? 'één dag' : n === 3 ? 'drie dagen' : `${n} dagen`} gereserveerd.`;
  const start = sentence(previous);
  return text === start || text.startsWith(start + ' ') || text.startsWith(start + '\n')
    ? sentence(days) + text.slice(start.length) : text;
}

function SettingsEditor({ settings, version, busy, onSave, onExport, registerLeave, onResolve }: {
  settings: Settings; version: number; busy: boolean; onSave: (s: unknown, version: number) => Promise<boolean>;
  onExport: () => void; registerLeave: RegisterLeave; onResolve: () => void;
}) {
  const { termsVersion, ...values } = settings;
  const editor = useVersionedForm({
    ...values, deadlineDays: String(settings.deadlineDays), requestsEnabled: settings.requestsEnabled !== false,
  }, version, registerLeave, (fields, baseVersion) =>
    onSave({ ...fields, termsVersion, deadlineDays: Number(fields.deadlineDays),
      terms: updateDeadlineText(String(fields.terms), settings.deadlineDays, Number(fields.deadlineDays)) }, baseVersion), onResolve,
    (changes, previous) => typeof changes.terms === 'string'
      ? { ...changes, terms: updateDeadlineText(changes.terms, Number(previous.deadlineDays), Number(changes.deadlineDays ?? settings.deadlineDays)) }
      : changes);
  const { fields } = editor;
  return <div className="a-editor"><form key={editor.formKey} {...editor.formProps}>{editor.notice}<fieldset className="a-edit-fields" disabled={busy || editor.disabled}><section className="a-form-section"><h2>Jouw zaak</h2><div className="a-form-grid"><Field label="Naam" wide><input name="businessName" defaultValue={String(fields.businessName)} required maxLength={120} /></Field><Field label="E-mail voor reserveringen"><input name="ownerEmail" type="email" defaultValue={String(fields.ownerEmail)} maxLength={180} /></Field><Field label="Antwoordadres voor klanten"><input name="replyTo" type="email" defaultValue={String(fields.replyTo)} maxLength={180} /></Field></div></section><section className="a-form-section"><h2>Handmatige overschrijving</h2><div className="a-form-grid"><Field label="Begunstigde" wide><input name="beneficiary" defaultValue={String(fields.beneficiary)} maxLength={180} /></Field><Field label="IBAN"><input name="iban" autoCapitalize="characters" defaultValue={String(fields.iban)} maxLength={40} /></Field><Field label="Betaaltermijn (kalenderdagen)"><input name="deadlineDays" type="number" min={1} max={30} required defaultValue={String(fields.deadlineDays)} /></Field><Field label="Ophalen en praktische informatie" wide><textarea name="pickup" rows={4} defaultValue={String(fields.pickup)} maxLength={2000} /></Field></div></section><section className="a-form-section"><h2>Afspraken en privacy</h2><p className="a-subtle">Deze aanvullingen verschijnen bij het reserveren en onderaan de <a href="/algemene-voorwaarden" target="_blank" rel="noreferrer">voorwaarden</a> en <a href="/privacy" target="_blank" rel="noreferrer">privacyverklaring</a>. Bekijk de pagina’s na het opslaan.</p>{Number(fields.deadlineDays) !== settings.deadlineDays && <p className="a-info" role="status">Je wijzigt de betaaltermijn. {updateDeadlineText(String(fields.terms), settings.deadlineDays, Number(fields.deadlineDays)) !== fields.terms ? 'De eerste standaardzin wordt bij het opslaan aangepast. Controleer de rest van je tekst.' : 'Controleer ook de termijn in je eigen teksten voor nieuwe reserveringen.'}</p>}<div className="a-form-grid"><Field label="Reserveringsvoorwaarden"  wide><textarea name="terms" rows={6} defaultValue={String(fields.terms)} maxLength={8000} /></Field><Field label="Privacyinformatie" wide><textarea name="privacy" rows={6} defaultValue={String(fields.privacy)} maxLength={8000} /></Field></div></section><section className="a-form-section"><label className="a-checkbox"><input name="requestsEnabled" type="checkbox" defaultChecked={Boolean(fields.requestsEnabled)} /><span>Klanten kunnen hun selectie laten reserveren</span></label><p className="a-subtle">Naam en e-mailadres worden opgeslagen. Prijs en betaalafspraak kunnen daarna bevestigd worden.</p><label className="a-checkbox"><input name="reservationsEnabled" type="checkbox" defaultChecked={Boolean(fields.reservationsEnabled)} /><span>Meteen betaalinstructies tonen bij geprijsde objecten</span></label><p className="a-subtle">De gegevens en voorwaarden moeten compleet zijn. Controleer de verzendstatus van een proefreservatie in de uitbox.</p><button className="a-button a-fit" disabled={busy}>{busy ? 'Opslaan…' : 'Instellingen opslaan'}<Check size={16} /></button></section></fieldset></form><aside className="a-editor-aside"><h2>Je gegevens</h2><p>Producten, klanten en bestellingen zijn alleen toegankelijk in je privéwerkruimte. Je kunt hieronder een leesbare export bewaren.</p><h3>Gegevens meenemen</h3><p>Download een leesbare export. Voor een volledige reservekopie inclusief foto’s gebruik je de backupopdracht uit de handleiding.</p><button className="a-secondary" onClick={onExport}><Download size={15} />Gegevens exporteren</button></aside></div>;
}

function AccountSettings({ online, email }: { online: boolean; email: string }) {
  const { notify } = useToast();
  const [busy,setBusy] = useState(false), [message,setMessage] = useState(''), [error,setError] = useState('');
  useEffect(() => { if (error) notify({ id: 'account-action', tone: 'error', message: error }); }, [error, notify]);
  useEffect(() => { if (message) notify({ id: 'account-action', tone: 'success', message }); }, [message, notify]);
  if (!online) return null;
  async function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form=event.currentTarget, values=new FormData(form); setBusy(true); setMessage(''); setError('');
    if(values.get('password')!==values.get('confirmation')) {setError('De nieuwe wachtwoorden komen niet overeen.');setBusy(false);return;}
    notify({ id: 'account-action', tone: 'loading', message: 'Wachtwoord wijzigen…' });
    try { await api('/api/account/password',Object.fromEntries(values)); form.reset();setMessage('Je wachtwoord is gewijzigd. Andere sessies zijn uitgelogd.'); }
    catch(e) {setError((e as Error).message);} finally {setBusy(false);}
  }
  return <section className="a-form-section a-account"><h2>Je account</h2><p>Je logt in met <strong>{email}</strong>. Dit e-mailadres staat vast.</p><details><summary>Wachtwoord wijzigen</summary><form onSubmit={change}><input type="text" name="username" autoComplete="username" value={email} readOnly hidden /><div className="a-form-grid"><Field label="Huidig wachtwoord" wide><input name="currentPassword" type="password" autoComplete="current-password" required maxLength={200} /></Field><Field label="Nieuw wachtwoord"><input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={200} required aria-describedby="password-help" /></Field><Field label="Herhaal je nieuwe wachtwoord"><input name="confirmation" type="password" autoComplete="new-password" minLength={12} maxLength={200} required /></Field></div><p id="password-help" className="a-subtle">Minstens 12 tekens, met een hoofdletter, kleine letter, cijfer en symbool.</p>{error && <p role="alert" className="a-error">{error}</p>}{message && <p role="status">{message}</p>}<button className="a-button a-fit" disabled={busy}>{busy?'Wijzigen…':'Nieuw wachtwoord bewaren'}</button></form></details></section>;
}
