'use client';

import { useLayoutEffect, useMemo, useRef, useState, type RefObject, type ReactNode } from 'react';
import { useToast } from './toasts';
import { ArrowDownUp, ArrowRight, ArrowUpRight, Check, ChevronRight, Clock3, FileText, ImagePlus, LayoutGrid, List, LockKeyhole, Plus, Search, X } from 'lucide-react';
import { objects as suppliedObjects } from '@/lib/collection';
import { availability, dateTime, money, netPaid, pickupDeadline, pickupDateLabel, type AdminStore, type Item } from '@/lib/backend/types';
import { itemTitle, materialGroups, materialName, missingFields } from '@/lib/inventory';

export type Filter = 'all' | 'draft' | 'ready' | 'published' | 'sold' | 'archived';
const filters: { id: Filter; label: string }[] = [{ id: 'all', label: 'Alle producten' }, { id: 'draft', label: 'Concepten' }, { id: 'ready', label: 'Klaar' }, { id: 'published', label: 'Gepubliceerd' }, { id: 'sold', label: 'Verkocht' }, { id: 'archived', label: 'Archief' }];
export function itemState(store: AdminStore, item: Item) { return item.publication === 'archived' ? 'archived' : availability(store, item.id) === 'sold' ? 'sold' : item.publication === 'published' ? 'published' : item.editorReady ? 'ready' : 'draft'; }
const stateName = (status: string) => ({ draft: 'Concept', ready: 'Klaar', published: 'Gepubliceerd', sold: 'Verkocht', archived: 'Archief' })[status];
function productStatus(store: AdminStore, item: Item) {
  return availability(store, item.id) === 'reserved' ? 'Gereserveerd' : stateName(itemState(store, item));
}
export function ProductStatus({ store, item }: { store: AdminStore; item: Item }) {
  const state = itemState(store, item);
  const label = productStatus(store, item);
  return <span className={`inv-status ${state}`} title={stateName(state)}><span />{label}</span>;
}
const touched = (item: Item) => item.updatedAt || item.createdAt;
function relativeDate(value: string) {
  const date = new Date(value); const now = new Date();
  if (date.toDateString() === now.toDateString()) return 'Vandaag';
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Gisteren';
  return new Intl.DateTimeFormat('nl-BE', { day: 'numeric', month: 'short' }).format(date);
}
function ProductPicture({ item }: { item: Item }) { return item.photos[0] ? <img src={`/api/images/${item.photos[0].id}?size=grid`} alt={item.photos[0].alt || itemTitle(item)} loading="lazy" /> : <span className="inv-no-photo"><ImagePlus size={26} strokeWidth={1.3} /><span>Nog geen foto</span></span>; }

type ListPosition = { id: string; index: number; top: number };
export function initialInventory(filter: Filter = 'all') {
  return { filter, query: '', material: 'all', sort: 'recent', view: 'grid' as 'grid' | 'list', position: null as ListPosition | null };
}
export function Inventory({ store, onEdit, onNew, context }: {
  store: AdminStore; onEdit: (item: Item) => void; onNew: () => void;
  context: RefObject<ReturnType<typeof initialInventory>>;
}) {
  const [filter, setFilter] = useState(context.current.filter);
  const [query, setQuery] = useState(context.current.query);
  const [material, setMaterial] = useState(context.current.material);
  const [sort, setSort] = useState(context.current.sort);
  const [view, setView] = useState(context.current.view);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const active = list.current?.querySelector<HTMLElement>('.inv-tabs [aria-pressed=true]');
    const tabs = active?.parentElement;
    if (active && tabs) {
      const row = tabs.getBoundingClientRect(), selected = active.getBoundingClientRect();
      if (selected.left < row.left || selected.right > row.right) tabs.scrollLeft += selected.left - row.left;
    }
  }, [filter]);
  useLayoutEffect(() => {
    const previous = context.current.position;
    if (!previous || !list.current) return;
    context.current.position = null;
    const entries = Array.from(list.current.querySelectorAll<HTMLElement>('[data-item]'));
    const target = entries.find(button => button.dataset.item === previous.id)
      ?? entries[Math.min(previous.index, entries.length - 1)];
    if (!target) { list.current.querySelector<HTMLInputElement>('input[type=search]')?.focus(); return; }
    target.focus({preventScroll: true});
    window.scrollTo({top: window.scrollY + target.getBoundingClientRect().top - previous.top, behavior: 'instant'});
  }, [context]);
  function edit(item: Item) {
    const button = list.current?.querySelector<HTMLElement>(`[data-item="${item.id}"]`);
    const position = { id: item.id, index: rows.indexOf(item), top: button?.getBoundingClientRect().top ?? 0 };
    context.current = { filter, query, material, sort, view, position };
    onEdit(item);
  }
  const [exportNotice, setExportNotice] = useState('');
  const { notify } = useToast();
  const counts = useMemo(() => Object.fromEntries(filters.map(f => [f.id, store.items.filter(i => f.id === 'all' ? i.publication !== 'archived' : itemState(store, i) === f.id).length])), [store]);
  const rows = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('nl-BE');
    return store.items.filter(i => (filter === 'all' ? i.publication !== 'archived' : itemState(store, i) === filter) && (material === 'all' || i.materialGroup === material) && `${i.productNumber || ''} ${(i.previousNumbers || []).join(' ')} ${i.title} ${i.description} ${i.material} ${i.maker}`.toLocaleLowerCase('nl-BE').includes(q)).sort((a, b) => sort === 'number' ? (a.productNumber || 'ZZ').localeCompare(b.productNumber || 'ZZ', 'nl', { numeric: true }) : sort === 'title' ? itemTitle(a).localeCompare(itemTitle(b), 'nl') : sort === 'price' ? a.priceCents - b.priceCents : touched(b).localeCompare(touched(a)));
  }, [store, query, filter, material, sort]);
  function exportProducts() {
    const cell = (value: string) => `"${(/^[=+@\-\t\r]/.test(value) ? "'" : '') + value.replaceAll('"', '""')}"`;
    const body = '\uFEFF' + [['Productnummer', 'Titel', 'Materiaal', 'Beschrijving', 'Stijl / Periode', 'Afmetingen', 'Staat', 'Prijs EUR', 'Status'], ...rows.map(i => [i.productNumber || '', i.title, materialName(i.materialGroup), i.description, i.date, i.dimensions, i.condition, i.priceUnset ? '' : (i.priceCents / 100).toFixed(2).replace('.', ','), productStatus(store, i) || ''])].map(row => row.map(cell).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = 'lothuus-producten.csv'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); const message = `${rows.length} producten geëxporteerd. Foto’s zijn niet inbegrepen.`; setExportNotice(message); notify({ id: 'product-export', tone: 'success', message });
  }
  return <div ref={list} className="inventory"><div className="inv-tabs" role="group" aria-label="Productstatus">{filters.map(f => <button key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}<span>{counts[f.id]}</span></button>)}</div><div className="inv-toolbar"><label className="inv-search"><Search size={18} /><input type="search" aria-label="Zoek producten" placeholder="Zoek op nummer, titel of beschrijving…" value={query} onChange={e => setQuery(e.target.value)} /></label><select aria-label="Filter op materiaal" value={material} onChange={e => setMaterial(e.target.value)}><option value="all">Materiaal</option>{materialGroups.map(m => <option value={m.code} key={m.code}>{m.label}</option>)}</select><div className="inv-sort"><ArrowDownUp size={15} /><select aria-label="Sorteer producten" value={sort} onChange={e => setSort(e.target.value)}><option value="recent">Recent eerst</option><option value="number">Nummer</option><option value="title">Titel A–Z</option><option value="price">Prijs oplopend</option></select></div><div className="inv-view" role="group" aria-label="Weergave"><button aria-label="Rasterweergave" aria-pressed={view === 'grid'} onClick={() => setView('grid')}><LayoutGrid size={17} /></button><button aria-label="Lijstweergave" aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={19} /></button></div></div>
    <div className="inv-result-line"><span>{rows.length} {rows.length === 1 ? 'product' : 'producten'}{material !== 'all' ? ` in ${materialName(material).toLowerCase()}` : ''}</span><div>{(query || material !== 'all' || filter !== 'all') && <button onClick={() => { setQuery(''); setMaterial('all'); setFilter('all'); }}><X size={13} />Filters wissen</button>}<button disabled={!rows.length} onClick={exportProducts}>Producten exporteren<ArrowUpRight size={13} /></button></div></div>{exportNotice && <p className="a-notice" role="status"><Check size={15} />{exportNotice}</p>}
    {rows.length ? view === 'grid' ? <div className="inv-grid">{rows.map(item => <button data-item={item.id} className="inv-product" key={item.id} onClick={() => edit(item)}><div className="inv-product-image"><ProductPicture item={item} /><div className="inv-product-badges"><span className="inv-number">{item.productNumber || 'Nummer te kiezen'}</span><ProductStatus store={store} item={item} /></div><span className="inv-edit">Product bewerken<ArrowUpRight size={15} /></span></div><div className="inv-product-copy"><div><h2>{itemTitle(item)}</h2><span>{materialName(item.materialGroup)}</span></div><strong>{item.priceUnset ? 'Nog geen prijs' : money(item.priceCents)}</strong></div><div className="inv-product-footer"><span>{item.photos.length} foto’s</span><span>{relativeDate(touched(item))} bewerkt</span></div></button>)}</div> : <div className="a-table-wrap inv-table"><table><thead><tr><th>Product</th><th>Materiaal</th><th>Status</th><th>Vaste prijs</th><th>Laatst bewerkt</th><th><span className="sr-only">Openen</span></th></tr></thead><tbody>{rows.map(item => <tr key={item.id}><td><button data-item={item.id} className="a-object-cell" onClick={() => edit(item)}><span className="inv-table-image"><ProductPicture item={item} /></span><span><small>{item.productNumber || 'Nummer te kiezen'}</small><strong>{itemTitle(item)}</strong></span></button></td><td>{materialName(item.materialGroup)}</td><td><ProductStatus store={store} item={item} /></td><td>{item.priceUnset ? 'Nog in te vullen' : money(item.priceCents)}</td><td>{relativeDate(touched(item))}</td><td><button aria-label={`${itemTitle(item)} bewerken`} className="a-link" onClick={() => edit(item)}><ArrowUpRight size={17} /></button></td></tr>)}</tbody></table></div> : <div className="inv-empty"><span><ImagePlus size={34} strokeWidth={1.2} /></span><h2>{store.items.length ? 'Geen producten in deze weergave' : 'Je collectie begint met één product.'}</h2><p>{store.items.length ? 'Probeer een andere zoekterm of maak je filters leeg.' : 'Een foto, een naam, een verhaal. Begin gerust met wat je al weet; je kunt de rest later aanvullen.'}</p><button className="a-button" onClick={store.items.length ? () => { setQuery(''); setMaterial('all'); setFilter('all'); } : onNew}>{store.items.length ? 'Alle producten bekijken' : 'Je eerste product toevoegen'}{store.items.length ? <ArrowRight size={16} /> : <Plus size={16} />}</button></div>}
    <div className="inv-bottom-note"><LockKeyhole size={13} /><span>Nieuwe teksten en uploads blijven privé tot publicatie. Bij een import blijven de oorspronkelijke foto’s online. Je keuze en volgorde van die foto’s zijn zichtbaar.</span></div>
  </div>;
}

function FollowUp({ store, onReservation }: {store: AdminStore; onReservation: (id: string) => void}) {
  const tasks = store.reservations.flatMap(r => {
    const paid = netPaid(r);
    const late = r.status === 'expired' && paid > 0;
    if ((!late && r.status !== 'active') || (r.fulfilment === 'pickup_arranged' && paid === r.priceCents)) return [];
    const pickup = pickupDeadline(r);
    const label = late ? 'Late betaling controleren' : r.pricePending ? 'Prijs bevestigen'
      : r.paymentPending ? 'Betaalafspraak klaarzetten' : paid > r.priceCents ? 'Te veel ontvangen'
      : pickup ? 'Afhaling afspreken' : 'Bank controleren';
    return [{ id: r.id, name: r.contact.name, label, reference: r.reference, deadline: pickup || r.deadline,
      when: pickup ? `Ophalen voor ${pickupDateLabel(pickup)}` : dateTime(r.deadline) }];
  }).sort((a,b) => Date.parse(a.deadline) - Date.parse(b.deadline));
  if (!tasks.length) return null;
  return <section className="ov-followup"><h2>Op te volgen</h2>
    {tasks.slice(0, 3).map(task => <button key={task.id} onClick={() => onReservation(task.id)}>
      <span><strong>{task.label}</strong><small>{task.reference} · {task.name}</small></span>
      <time dateTime={task.deadline}>{task.when}</time><ChevronRight size={16}/>
    </button>)}
  </section>;
}
export function WorkspaceOverview({ store, onNew, onEdit, onProducts, updates, onReservation, showTasks }: {
  updates?: ReactNode; store: AdminStore; onNew: () => void; onEdit: (item: Item) => void;
  onProducts: (filter: Filter) => void; onReservation: (id: string) => void; showTasks: boolean;
}) {
  const [showSource, setShowSource] = useState(false);
  const [sourceMaterial, setSourceMaterial] = useState('alles');
  const recent = [...store.items].filter(i => i.publication !== 'archived').sort((a, b) => touched(b).localeCompare(touched(a))).slice(0, 4);
  const concepts = store.items.filter(i => itemState(store, i) === 'draft');
  const complete = store.items.filter(i => itemState(store, i) === 'ready');
  const photos = suppliedObjects.slice(0, 3);
  const sourceIds = new Set(suppliedObjects.map(item => item.id));
  const imported = store.items.filter(i => i.sourceReference && sourceIds.has(i.sourceReference)).length;
  const sourcePhotoCount = suppliedObjects.reduce((count, item) => count + (item.photos?.length || 1), 0);
  return <div className="workspace-overview">
    {showTasks && <FollowUp store={store} onReservation={onReservation}/>}
    {!store.items.length && <section className="ov-welcome"><div className="ov-welcome-copy"><h2>Geef mooie vondsten<br />een plek in je collectie.</h2><p>Begin met wat je hebt. Een eerste foto, een paar woorden. Je kunt alles op je eigen tempo aanvullen.</p><button className="a-button" onClick={onNew}><Plus size={18} />Product toevoegen</button><span className="ov-private"><LockKeyhole size={13} />Je begint altijd met een privéconcept.</span></div><div className="ov-photo-composition" aria-label="Een greep uit de aangeleverde fotocollectie">{photos.map((p, i) => <figure key={p.id}><img src={p.image} alt={p.title} /><figcaption>{['Keramiek', 'Glas', 'Hout / riet'][i]}</figcaption></figure>)}</div></section>}
    <section className="ov-recent"><div className="a-section-heading"><div><h2>{recent.length ? 'Verder werken' : 'Rustig beginnen, makkelijk verdergaan'}</h2><p className="a-subtle">{recent.length ? 'Je laatst bewerkte producten, binnen handbereik.' : 'Je hoeft je productfiche niet in één keer af te werken.'}</p></div>{recent.length > 0 && <button className="a-link" onClick={() => onProducts('all')}>Alle producten<ArrowRight size={15} /></button>}</div>{recent.length ? <div className="ov-recent-list">{recent.map(item => { const missing = missingFields(item); return <button key={item.id} className="ov-recent-item" onClick={() => onEdit(item)}><div className="ov-recent-image"><ProductPicture item={item} /></div><div className="ov-recent-title"><span>{item.productNumber || materialName(item.materialGroup)}</span><h3>{itemTitle(item)}</h3><p>{missing.length ? `${missing.length} ${missing.length === 1 ? 'onderdeel' : 'onderdelen'} nog aan te vullen` : 'Alle gegevens zijn ingevuld'}</p></div><ProductStatus store={store} item={item} /><span className="ov-recent-date"><Clock3 size={13} />{relativeDate(touched(item))}</span><ChevronRight size={19} /></button>; })}</div> : <div className="ov-first-steps"><div><span className="ov-step-icon"><ImagePlus size={23} strokeWidth={1.4} /></span><h3>Begin met je foto’s</h3><p>Sleep ze naar je fiche. De mooiste komt vooraan.</p></div><div><span className="ov-step-icon"><FileText size={23} strokeWidth={1.4} /></span><h3>Vertel het verhaal</h3><p>Typ of plak je tekst. Wij helpen je met verdelen.</p></div><div><span className="ov-step-icon"><Check size={23} strokeWidth={1.4} /></span><h3>Bewaar voor later</h3><p>Je concept blijft privé en staat klaar als jij verder wilt.</p></div></div>}</section>
    <div className="ov-shortcuts"><button onClick={() => onProducts('all')}><span><LayoutGrid size={18} />Je producten</span><strong>{store.items.filter(i => i.publication !== 'archived').length}<ArrowUpRight size={18} /></strong></button><button onClick={() => onProducts('draft')}><span><FileText size={18} />Verder aanvullen</span><strong>{concepts.length}<ArrowUpRight size={18} /></strong></button><button onClick={() => onProducts('ready')}><span><Check size={18} />Klaar om te publiceren</span><strong>{complete.length}<ArrowUpRight size={18} /></strong></button></div>
    {updates}
    <section className="ov-source"><div><h2>Aangeleverde fotocollectie</h2><p><strong>{suppliedObjects.length} producten · {sourcePhotoCount.toLocaleString('nl-BE')} foto’s</strong>{imported === suppliedObjects.length ? ' zijn gekoppeld aan je beheer. Je kunt de productfiches aanvullen en afzonderlijk publiceren.' : imported > 0 ? ` worden overgezet. ${imported} productfiches staan al als privéconcept klaar.` : ' staan in de fotocatalogus van de website en worden aan je beheer gekoppeld.'}</p><p className="pe-hint">De fotomappen houden hun importreferentie. Op je productfiche vind je het vaste productnummer.</p></div><button className="a-secondary" aria-expanded={showSource} onClick={() => setShowSource(!showSource)}>{showSource ? 'Fotocollectie sluiten' : 'Foto’s bekijken'}{showSource ? <X size={15} /> : <ArrowUpRight size={15} />}</button></section>
    {showSource && <section className="ov-source-browser"><label>Materiaal<select aria-label="Fotocatalogus filteren" value={sourceMaterial} onChange={e => setSourceMaterial(e.target.value)}><option value="alles">Alle materialen</option><option value="keramiek">Keramiek</option><option value="glas">Glas</option><option value="hout-riet-bamboe">Hout / riet / bamboe</option><option value="inox-ijzer">Inox / ijzer</option><option value="plastiek">Plastiek</option><option value="textiel">Textiel</option></select></label><div className="ov-source-grid">{suppliedObjects.filter(i => sourceMaterial === 'alles' || i.category === sourceMaterial).map(object => <figure key={object.id}><img src={object.image} alt={object.title} loading="lazy" /><figcaption><strong>Import {object.id}</strong><span>{object.photos?.length || 1} foto’s</span></figcaption></figure>)}</div></section>}
  </div>;
}
