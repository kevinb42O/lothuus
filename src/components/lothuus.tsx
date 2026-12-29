'use client';
import { displayProductTitle, shortProductTitle, photoDescription } from '@/lib/product-title';
import { observeFreshness } from '@/lib/client-refresh';
import { requestCatalogue } from '@/lib/catalogue-request';

import Image from 'next/image';
import { motion } from 'motion/react';
import { usePhotoSwipe } from './use-photo-swipe';
import { DoorwayHero } from './doorway-hero';
import { ArrowUpRight, Heart, Plus, Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { retryPhotoViaServer } from '@/lib/photo-fallback';
import { categories, categoryLabel, photoVariant, type Category, type CollectionObject } from '@/lib/collection';
import { Mosaic } from './mosaic';
import { Dialog } from './dialog';
import { HeartButton } from './heart-button';
import { LegalLinks } from './legal-page';
import { syncHeartSelection, trackHeart } from '@/lib/hearts/client';
import { SelectionDialog, type CheckoutAttempt, type CheckoutDraft, type SelectionObject } from './reservation';
import { detailLayout } from '@/lib/detail-layout';
import { money, type PublicSettings } from '@/lib/backend/types';
import { reconcileSelection, removeOrderedSelection } from '@/lib/selection';

function Wordmark({ footer = false }: { footer?: boolean }) {
  return <span className={`wordmark ${footer ? 'wordmark-footer' : ''}`} aria-label="LOTHUUS"><b>LO</b><span>THUUS</span></span>;
}
export function Detail({ object, saved, onSave, onClose, onSelection, count, settings }: { object: CollectionObject; saved: boolean; onSave: () => void; onClose: () => void; onSelection: () => void; count: number; settings?: PublicSettings | null }) {
  const [image, setImage] = useState({ src: photoVariant(object.image, 'detail'), width: 1200, height: 1600 });
  const photo = image.src;
  const photos = object.photos?.length ? object.photos : [{ id: object.id, alt: displayProductTitle(object.title), src: object.image }];
  const photoSource = (p: typeof photos[number]) => p.src ? photoVariant(p.src, 'detail') : `/api/images/${p.id}?size=detail`;
  const requestedPhoto = useRef<string | null>(null);
  const activePhotoIndex = Math.max(0, photos.findIndex(p => photoSource(p) === photo));
  const [viewport, setViewport] = useState({ width: 1200, height: 900 });
  const [photoError, setPhotoError] = useState('');
  const photoRequest = useRef(0);
  const photoFrame = useRef<HTMLDivElement>(null);
  const photoStrip = useRef<HTMLDivElement>(null);
  const revealPhoto = useRef(false);
  const swipe = usePhotoSwipe(activePhotoIndex, photos.length, index => choosePhoto(photoSource(photos[index]), false));
  // The catalogue can refresh while the dialog is open, including during a decode.
  useLayoutEffect(() => {
    const sources = photos.map(photoSource);
    if (requestedPhoto.current && !sources.includes(requestedPhoto.current)) {
      photoRequest.current++;
      requestedPhoto.current = null;
      setPhotoError('');
    }
    if (!sources.includes(photo)) {
      setImage({ src: sources[0], width: 1200, height: 1600 });
    }
  }, [object.photos, object.image, photo]);
  useLayoutEffect(() => {
    // At either end, keep the keyboard on the remaining navigation arrow.
    const frame = photoFrame.current;
    if (frame?.contains(document.activeElement) && document.activeElement?.matches('.detail-photo-arrow[hidden]')) {
      frame.querySelector<HTMLButtonElement>('.detail-photo-arrow:not([hidden])')?.focus({ preventScroll: true });
    }
  }, [activePhotoIndex, photos.length]);
  useLayoutEffect(() => {
    if (!revealPhoto.current) return;
    revealPhoto.current = false;
    if (window.innerWidth > 700) return;
    const frame = photoFrame.current;
    const dialog = frame?.closest('dialog');
    if (!frame || !dialog) return;
    const photoBounds = frame.getBoundingClientRect();
    const dialogBounds = dialog.getBoundingClientRect();
    const top = dialogBounds.top + dialog.clientTop;
    const bottom = top + dialog.clientHeight;
    if (photoBounds.top < top - 1 || photoBounds.bottom > bottom + 1) {
      dialog.scrollTo({
        top: Math.max(0, dialog.scrollTop + photoBounds.top - top),
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
    }
  }, [image]);
  useEffect(() => {
    const strip = photoStrip.current;
    if (!strip || strip.scrollWidth <= strip.clientWidth) return;
    const active = strip.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!active) return;
    const bounds = strip.getBoundingClientRect();
    const selected = active.getBoundingClientRect();
    const delta = selected.left < bounds.left + 7 ? selected.left - bounds.left - 7
      : selected.right > bounds.right - 7 ? selected.right - bounds.right + 7 : 0;
    if (delta) strip.scrollTo({ left: strip.scrollLeft + delta, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }, [photo]);
  useEffect(() => {
    const resize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    resize(); window.addEventListener('resize', resize);
    return () => { photoRequest.current++; window.removeEventListener('resize', resize); };
  }, []);
  async function choosePhoto(src: string, reveal = true) {
    const request = ++photoRequest.current;
    requestedPhoto.current = src;
    setPhotoError('');
    const next = new window.Image(); next.src = src;
    try {
      try { await next.decode(); } catch (error) {
        if (!retryPhotoViaServer(next)) throw error;
        await next.decode();
      }
    } catch {
      if (request === photoRequest.current) {
        requestedPhoto.current = photo;
        setPhotoError('Deze foto kan niet worden geladen. Probeer opnieuw.');
      }
      return false;
    }
    if (request !== photoRequest.current) return false;
    revealPhoto.current = reveal;
    setImage({ src, width: next.naturalWidth, height: next.naturalHeight });
    return true;
  }
  function navigatePhoto(direction: -1 | 1) {
    if (photos.length < 2) return;
    const index = Math.max(0, photos.findIndex(p => photoSource(p) === (requestedPhoto.current || photo)));
    const next = index + direction;
    if (next < 0 || next >= photos.length) return;
    void choosePhoto(photoSource(photos[next]));
  }
  const layout = detailLayout(image.width / image.height, viewport, false, (photos.length > 1 ? 96 : 0));
  const dialogStyle = { width: layout.width, '--detail-gallery-width': `${layout.mode === 'split' ? Math.min(layout.width * .55, layout.width - 340) : layout.width}px`, '--detail-panel-height': `${viewport.height - Math.max(16, Math.min(24, viewport.height * .025)) * 2}px`, '--detail-photo-width': `${layout.photoWidth}px`, '--detail-photo-height': `${layout.photoHeight}px`, '--detail-strip-height': photos.length > 1 ? '96px' : '0px' } as CSSProperties;
  const live = object.priceCents !== undefined;
  const fullTitle = displayProductTitle(object.title);
  const detailTitle = shortProductTitle(object.title);
  const availability = object.availability || 'available';
  const description = (alt: string, index: number) => photoDescription(alt, object.title, index, photos.length);
  return <Dialog title={fullTitle} onClose={onClose} className={`detail-dialog detail-${layout.mode}`} style={dialogStyle}>
    <div className="detail-gallery">
    <div className="detail-image" ref={photoFrame} data-swipeable={photos.length > 1}
      {...swipe.handlers}
      onKeyDown={event => {
      if (photos.length > 1 && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault();
        navigatePhoto(event.key === 'ArrowLeft' ? -1 : 1);
      }
    }}><motion.div className="detail-photo-track" style={{ x: swipe.x }}>
      {photos.map((p, index) => {
        const src = photoSource(p);
        const active = index === activePhotoIndex;
        return <div className="detail-photo-slide" key={p.id} style={{ left: `${index * 100}%` }} aria-hidden={!active}>
          <Image src={src} onError={event => {
            if (!retryPhotoViaServer(event.currentTarget) && active) setPhotoError('Deze foto kan niet worden geladen.');
          }} unoptimized alt={active ? description(p.alt, index) : ''} width={image.width} height={image.height} sizes="(max-width: 700px) 95vw, 800px" loading={Math.abs(index - activePhotoIndex) <= 1 ? 'eager' : 'lazy'} draggable={false} onLoad={event => {
            const loaded = event.currentTarget;
            if (active && loaded.naturalWidth && loaded.naturalHeight) setImage(current => current.src === src && (current.width !== loaded.naturalWidth || current.height !== loaded.naturalHeight) ? { src, width: loaded.naturalWidth, height: loaded.naturalHeight } : current);
          }} />
        </div>;
      })}
    </motion.div>
      {photos.length > 1 && <>
        <button type="button" className="detail-photo-arrow detail-photo-prev" hidden={activePhotoIndex === 0} aria-label="Vorige foto" onClick={() => navigatePhoto(-1)}><ChevronLeft size={24} strokeWidth={1.7} aria-hidden="true" /></button>
        <button type="button" className="detail-photo-arrow detail-photo-next" hidden={activePhotoIndex === photos.length - 1} aria-label="Volgende foto" onClick={() => navigatePhoto(1)}><ChevronRight size={24} strokeWidth={1.7} aria-hidden="true" /></button>
        <span className="sr-only" role="status" aria-live="polite">Foto {activePhotoIndex + 1} van {photos.length}</span>
      </>}
    </div>
      {photos.length > 1 && <div className="detail-photo-strip" ref={photoStrip}>{photos.map((p, index) => <button key={p.id} aria-label={`Bekijk ${description(p.alt, index)}`} aria-pressed={index === activePhotoIndex} onClick={() => { void choosePhoto(photoSource(p)); }}><img onError={event => retryPhotoViaServer(event.currentTarget)} src={p.src ? photoVariant(p.src, 'thumb') : `/api/images/${p.id}?size=thumb`} alt="" /></button>)}</div>}
    </div>
    <div className="detail-content">
      <div className="detail-reading">
        <header className="detail-heading">
          <h2>{detailTitle}</h2>
          <p className="detail-price">{live ? money(object.priceCents!) : 'Prijs te bevestigen'}
            {settings === null ? <span role="status">Beschikbaarheid niet bijgewerkt</span> : <span className={`detail-stock detail-stock-${availability}`}>{({ available: 'Beschikbaar', reserved: 'Gereserveerd', sold: 'Verkocht' })[availability]}</span>}
          </p>
          <p className="detail-context">{[object.maker, object.date].filter(Boolean).join(' · ') || categoryLabel(object.category)}</p>
        </header>
        {photoError && <p className="detail-note" role="status">{photoError}</p>}
        <div className="detail-actions">
          <button type="button" className={`primary-button detail-add-button ${saved ? 'is-saved' : ''}`} aria-pressed={saved} onClick={onSave}>
            {saved ? <Check size={19} aria-hidden="true" /> : <Heart size={19} aria-hidden="true" />}
            {saved ? 'In mijn selectie' : 'Bewaar in mijn selectie'}
          </button>
          <p className="detail-save-status" role="status">{saved ? 'Bewaard. Kies nogmaals om te verwijderen.' : 'Je bewaart dit object zonder het te reserveren.'}</p>
          {count > 0 && <button className="text-link detail-selection-link" onClick={onSelection}>Bekijk mijn selectie ({count})<ArrowUpRight size={17} /></button>}
          {settings && availability === 'available' && <p className="detail-note">{!settings.acceptsReservations ? 'Nieuwe reserveringen zijn tijdelijk gesloten.' :
            <>Je reserveert voor {settings.deadlineDays} {settings.deadlineDays === 1 ? 'dag' : 'dagen'}. {live && settings.ready ? 'Je betaalt via overschrijving.' : 'Katrien bevestigt eerst de prijs en betaalafspraak.'}</>}</p>}
        </div>
        {object.dimensions && <dl className="detail-essentials">
          <div><dt>Afmetingen</dt><dd>{object.dimensions}</dd></div>
        </dl>}
        {object.condition && <section className="detail-condition"><h3>Staat</h3><p>{object.condition}</p></section>}
        <div className="detail-more">
          {object.description && <details className="detail-disclosure"><summary>Over dit object <Plus size={18} aria-hidden="true" /></summary><p>{object.description}</p></details>}
          <details className="detail-disclosure"><summary>Alle kenmerken <Plus size={18} aria-hidden="true" /></summary>
            <dl className="object-facts">
              <div><dt>Object</dt><dd>{fullTitle}</dd></div>
              <div><dt>Categorie</dt><dd>{categoryLabel(object.category)}</dd></div>
              {object.maker && <div><dt>Maker</dt><dd>{object.maker}</dd></div>}
              {object.date && <div><dt>Periode</dt><dd>{object.date}</dd></div>}
              {object.dimensions && <div><dt>Afmetingen</dt><dd>{object.dimensions}</dd></div>}
            </dl>
          </details>
        </div>
        {!live && object.source && <a href={object.source} target="_blank" rel="noreferrer" className="text-link">Herkomst & objectinformatie <ArrowUpRight size={15} /></a>}
      </div>
    </div>
  </Dialog>;
}

type Filter = Category | 'alles';

function CategoryFilters({ objects, filter, onSelect }: { objects: CollectionObject[]; filter: Filter; onSelect: (id: Filter) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const options = useMemo(() => {
    const active = new Set(objects.map(object => object.category));
    return categories.filter(category => category.id === 'alles' || active.has(category.id));
  }, [objects]);
  function reveal(button: HTMLButtonElement) {
    const list = row.current!;
    const left = button.getBoundingClientRect().left - list.getBoundingClientRect().left;
    const right = left + button.offsetWidth - list.clientWidth;
    if (left < 22) list.scrollLeft += left - 22;
    else if (right > -22) list.scrollLeft += right + 22;
  }
  useLayoutEffect(() => {
    const list = row.current!;
    const edges = () => {
      list.toggleAttribute('data-before', list.scrollLeft > 1);
      list.toggleAttribute('data-after', list.scrollLeft + list.clientWidth < list.scrollWidth - 1);
    };
    const resize = () => {
      const current = list.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
      if (current) reveal(current);
      edges();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(list);
    resize();
    list.addEventListener('scroll', edges, { passive: true });
    return () => { observer.disconnect(); list.removeEventListener('scroll', edges); };
  }, [filter, options]);
  return <div ref={row} className="category-filters" role="group" aria-label="Filter de collectie">
    {options.map(category => <button key={category.id} aria-pressed={filter === category.id} type="button"
      onFocus={event => reveal(event.currentTarget)} onClick={() => onSelect(category.id)}>{category.label}</button>)}
  </div>;
}

export function Lothuus() {
  const [arrived, setArrived] = useState(false);
  const onArrival = useCallback(() => setArrived(true), []);
  const [objects, setObjects] = useState<CollectionObject[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [publicSettings, setPublicSettings] = useState<PublicSettings | null>(null);
  const [catalogueError, setCatalogueError] = useState(false);
  const [filter, setFilter] = useState<Filter>('alles');
  const cataloguePending = useRef(false), catalogueLoaded = useRef(0);
  const catalogueTag = useRef<string | undefined>(undefined);
  const catalogueObjects = useRef<CollectionObject[]>([]);
  const refreshCatalogue = useCallback(async () => {
    if (cataloguePending.current) return;
    cataloguePending.current = true;
    setCatalogueError(false);
    try {
      const { data, tag } = await requestCatalogue(catalogueTag.current);
      catalogueLoaded.current = Date.now();
      if (!data) return;
      catalogueTag.current = tag;
      catalogueObjects.current = data.objects;
      setObjects(data.objects);
      setFilter(current => data.objects.some(item => item.category === current) ? current : 'alles');
      setSaved(current => reconcileSelection(current, data.objects));
      setPublicSettings(data.settings);
    } catch {
      catalogueTag.current = undefined;
      catalogueLoaded.current = 0;
      setCatalogueError(true);
      setPublicSettings(null);
    }
    finally { cataloguePending.current = false; }
  }, []);
  useEffect(() => { void refreshCatalogue(); return observeFreshness(refreshCatalogue, () => catalogueLoaded.current); }, [refreshCatalogue]);
  const filterAnchor = useRef<HTMLDivElement>(null);
  const returnToLink = useRef<string | null>(null);
  useLayoutEffect(() => {
    try {
      const previous = sessionStorage.getItem('lothuus-collection-return');
      sessionStorage.removeItem('lothuus-collection-return');
      if (!previous || location.hash !== '#collectie') return;
      const { category, path } = JSON.parse(previous);
      if (path === '/privacy' || path === '/algemene-voorwaarden' || path === '/afhalen') {
        returnToLink.current = path;
        if (categories.some(option => option.id === category)) setFilter(category);
      }
    } catch { /* The direct collection link also works without storage. */ }
  }, []);
  useEffect(() => {
    const section = filterAnchor.current?.parentElement;
    if (!section || !publicSettings || !returnToLink.current) return;
    let timer = 0;
    const restore = () => {
      const link = document.querySelector<HTMLElement>(`.site-footer a[href="${returnToLink.current}"]`);
      link?.scrollIntoView({ block: 'center', behavior: 'instant' });
      link?.focus({ preventScroll: true });
      returnToLink.current = null;
      observer.disconnect();
    };
    // The animated grid reaches its full height over multiple resize events.
    const observer = new ResizeObserver(() => {
      if (objects.length && !section.querySelector<HTMLElement>('.mosaic-wrap')?.offsetHeight) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(restore, 90);
    });
    observer.observe(section);
    return () => { observer.disconnect(); window.clearTimeout(timer); };
  }, [objects, publicSettings]);
  function chooseFilter(next: Filter) {
    if (next === filter) return;
    const toolbar = filterAnchor.current;
    if (toolbar) {
      const top = toolbar.getBoundingClientRect().top;
      if (top < -1 || top > window.innerHeight * .45) {
        window.scrollTo({ top: window.scrollY + top, behavior: 'instant' });
      }
    }
    setFilter(next);
    if (location.hash) history.replaceState(history.state, '', '#collectie');
  }
  const [detail, setDetail] = useState<CollectionObject | null>(null);
  const [panel, setPanel] = useState<'how' | 'selection' | 'contact' | null>(null);
  const snapshots = useRef<Record<string, { title: string; image: string }>>({});
  const [feedback, setFeedback] = useState('');
  const [checkoutDraft, setCheckoutDraft] = useState<CheckoutDraft>({ name: '', email: '', phone: '', message: '' });
  const checkoutAttempt = useRef<CheckoutAttempt | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  useEffect(() => {
    try { const info = JSON.parse(localStorage.getItem('lothuus-selection-info') || '{}'); snapshots.current = info && typeof info === 'object' && !Array.isArray(info) ? info : {}; const ids: unknown = JSON.parse(localStorage.getItem('lothuus-selection') || '[]'); if (Array.isArray(ids)) setSaved([...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length < 128))].slice(0, 500)); } catch { /* Private browsing still supports an in-memory selection. */ }
    setStorageReady(true);
  }, []);
  useEffect(() => { const sync = (event: StorageEvent) => { if (event.key !== 'lothuus-selection') return; try { const info = JSON.parse(localStorage.getItem('lothuus-selection-info') || '{}'); if (info && typeof info === 'object' && !Array.isArray(info)) snapshots.current = info; const ids: unknown = JSON.parse(event.newValue || '[]'); if (Array.isArray(ids)) setSaved(reconcileSelection([...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length < 128))].slice(0, 500), objects)); } catch {} }; window.addEventListener('storage', sync); return () => window.removeEventListener('storage', sync); }, [objects]);
  useEffect(() => { if (storageReady) { try { for (const object of objects) if (saved.includes(object.id)) snapshots.current[object.id] = { title: displayProductTitle(object.title), image: object.image }; localStorage.setItem('lothuus-selection-info', JSON.stringify(Object.fromEntries(saved.map(id => [id, snapshots.current[id]])))); localStorage.setItem('lothuus-selection', JSON.stringify(saved)); } catch { /* Selection remains usable without storage. */ } } }, [saved, storageReady, objects]);
  const selected: SelectionObject[] = saved.map(id => {
    const current = objects.find(object => object.id === id);
    if (current) return current;
    return { id, title: snapshots.current[id]?.title || 'Bewaard object', image: snapshots.current[id]?.image || '', category: 'objecten', date: '', material: '', dimensions: '', maker: '', source: '', credit: '', imageSource: '', license: '', description: '', missing: true };
  });
  const currentDetail = detail ? objects.find(o => o.id === detail.id || o.sourceReference === detail.id) : null;
  const filtered = useMemo(() => filter === 'alles' ? objects : objects.filter(object => object.category === filter), [objects, filter]);
  useEffect(() => {
    if (!storageReady) return;
    const refresh = () => { if (!document.hidden) { void syncHeartSelection(saved); } };
    refresh();
    window.addEventListener('online', refresh); window.addEventListener('focus', refresh);
    return () => { window.removeEventListener('online', refresh); window.removeEventListener('focus', refresh); };
  }, [saved, storageReady]);
  const toggleSaved = useCallback((id: string) => {
    const removing = saved.includes(id);
    void trackHeart(id, !removing, saved);
    setFeedback(removing ? 'Verwijderd uit je selectie' : 'Toegevoegd aan je selectie');
    setSaved(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  }, [saved]);
  useEffect(() => { if (!feedback) return; const timer = setTimeout(() => setFeedback(''), 4500); return () => clearTimeout(timer); }, [feedback]);
  function openSelection() { setDetail(null); setPanel('selection'); setFeedback(''); }
  return <>
    <a href="#collectie" className="skip-link">Naar de collectie</a>
    <main>
      <DoorwayHero onArrival={onArrival}>
        <section id="collectie" tabIndex={-1} className="collection-section" aria-label="LOTHUUS vintagecollectie">
          <div ref={filterAnchor} aria-hidden="true" />
          <header className="collection-toolbar collection-navbar">
            <a href="#collectie" className="brand-link" aria-label="LOTHUUS, naar het begin van de collectie"><Wordmark /></a>
            <CategoryFilters objects={objects} filter={filter} onSelect={chooseFilter} />
            <button className="selection-button" onClick={openSelection} aria-label={`Mijn selectie, ${saved.length} ${saved.length === 1 ? 'object' : 'objecten'}`}>
              <Heart size={18} strokeWidth={1.4} /><span className="selection-label">Mijn selectie</span>
              {saved.length > 0 && <span className="selection-count">{saved.length}</span>}
            </button>
          </header>
          <a className="skip-link" href="#collectie-info">Naar uitleg en contact</a>
          {catalogueError ? <div className="catalogue-notice" role="alert">
            {objects.length ? 'Beschikbaarheid niet bijgewerkt.' : 'De collectie kon niet worden geladen.'}
            <button className="text-link" onClick={() => void refreshCatalogue()}>Opnieuw proberen</button>
          </div> : !publicSettings && <p className="catalogue-notice" role="status">{objects.length ? 'Beschikbaarheid controleren…' : 'Collectie laden…'}</p>}
          {filtered.length ? <Mosaic objects={filtered} filterKey={filter} focused={filter !== 'alles'} saved={saved} onToggle={toggleSaved} onOpen={setDetail} />
            : publicSettings && <p className="catalogue-empty">Binnenkort vind je hier nieuwe objecten. Kom gerust nog eens kijken.</p>}
          <div className="collection-bottom" id="collectie-info" tabIndex={-1}>
            {filtered.length > 0 && <span>{filtered.length} {filtered.length === 1 ? 'object' : 'objecten'} met een verleden</span>}
            <p>Het mooiste vind je als je even blijft kijken.</p>
            <button className="text-link" onClick={() => setPanel('how')}>Hoe werkt reserveren? <Plus size={14} /></button>
          </div>
        </section>
      </DoorwayHero>
      <section className="house-section" id="huis" aria-labelledby="house-heading" inert={!arrived}>
        <div className="house-photographs">
          <figure className="house-photo"><Image src="/house/lothuus-today-restored.png" alt="LOTHUUS vandaag: de okerkleurige gevel met donkere ramen, balkon en de boom voor het huis" width={1604} height={981} sizes="(max-width: 540px) 100vw, 45vw" loading="lazy" fetchPriority="low" /><figcaption><span>Het huis, vandaag</span><span>LOTHUUS</span></figcaption></figure>
          <div className="house-history"><figure className="house-photo historic-photo"><Image src="/house/lothuus-historic-restored.png" alt="Historische sepiafoto van hetzelfde LOTHUUS-huis, gezien vanaf de straathoek" width={1535} height={1024} sizes="(max-width: 540px) 55vw, 24vw" /><figcaption>Het huis, vroeger</figcaption></figure><p>Hetzelfde huis.<br /><em>Een ander hoofdstuk.</em></p></div>
        </div>
        <div className="house-copy"><span className="house-small-wordmark"><Wordmark /></span><h2 id="house-heading">Een huis voor cultuur<br />en <em>ontmoeting</em></h2><p>Sommige plekken brengen iets samen. Mensen en ideeën. Kunst en muziek. Het vertrouwde en het onverwachte.</p><p>LOTHUUS is zo’n plek. Ook onze liefde voor vintage begint hier: bij dingen die blijven boeien, en de verhalen die we met elkaar delen.</p><div className="house-topics"><span>CONCERTS</span><span>ART</span><span>MEETINGS</span><span>EVENTS</span></div><button className="text-link" onClick={() => setPanel('contact')}>Laten we kennismaken <ArrowUpRight size={17} /></button></div>
      </section>
    </main>
    <footer className="site-footer" inert={!arrived} onClick={event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>('.legal-links a, a[href="/afhalen"]');
      if (!link) return;
      history.replaceState(history.state, '', '#collectie');
      try { sessionStorage.setItem('lothuus-collection-return', JSON.stringify({ category: filter, path: link.pathname })); } catch {}
    }}><div className="footer-top"><a href="#" aria-label="LOTHUUS, naar boven"><Wordmark footer /></a><p>Een huis voor cultuur<br />en ontmoeting.</p><a className="text-link" href="/afhalen">Afhalen en route <ArrowUpRight size={16} /></a></div><div className="footer-bottom"><span>© {new Date().getFullYear()} LOTHUUS</span><span>Met aandacht verzameld. Met liefde doorgegeven.</span><span>LOTHUUS collectie · <a href="/admin">Beheer</a></span></div>
      <div className="footer-colophon">
        <LegalLinks />
        <a className="footer-credit" href="https://www.webaanzee.be/" target="_blank" rel="noopener noreferrer">
          <span>Design &amp; development</span>
          <Image src="/branding/webaanzee.webp" alt="Webaanzee" width={600} height={72} unoptimized />
          <ArrowUpRight size={14} aria-hidden="true" />
          <span className="sr-only"> (opent in een nieuw tabblad)</span>
        </a>
      </div>
    </footer>
    <div className={`selection-feedback ${feedback ? 'is-visible' : ''}`} role="status" aria-live="polite">{feedback && <><Heart size={16} fill="currentColor" /><span>{feedback}</span><button onClick={openSelection}>Bekijk selectie<ArrowUpRight size={15} /></button></>}</div>
    {panel === 'selection' && <SelectionDialog objects={selected} settings={publicSettings} catalogueError={catalogueError}
      draft={checkoutDraft} onDraft={setCheckoutDraft} attempt={checkoutAttempt} onClose={() => setPanel(null)}
      onRemove={toggleSaved} onOpen={setDetail} onRefresh={() => { void refreshCatalogue(); }}
      onOrdered={ids => {
        setCheckoutDraft({ name: '', email: '', phone: '', message: '' });
        setSaved(current => removeOrderedSelection(current, ids, catalogueObjects.current));
        void refreshCatalogue();
      }} />}
    {currentDetail && <Detail key={currentDetail.id} object={currentDetail}
      saved={saved.includes(currentDetail.id)} onSave={() => toggleSaved(currentDetail.id)} onClose={() => setDetail(null)}
      onSelection={openSelection} count={saved.length} settings={publicSettings} />}
    {detail && !currentDetail && <Dialog title="Object niet meer beschikbaar" onClose={() => setDetail(null)} className="info-dialog">
      <h2>Niet meer beschikbaar</h2>
      <p>{displayProductTitle(detail.title)} staat niet meer in de collectie.</p>
      {saved.includes(detail.id) && <button className="text-link" onClick={() => { toggleSaved(detail.id); setDetail(null); }}>Verwijder uit mijn selectie</button>}
    </Dialog>}
    {panel === 'how' && <Dialog title="Hoe werkt reserveren?" onClose={() => setPanel(null)} className="info-dialog">
      <h2>Hoe werkt reserveren?</h2>
      <div className="how-step"><Heart size={22} strokeWidth={1.2} /><div><h3>Bewaar je favorieten</h3><p>Open een object en kies ‘Bewaar in mijn selectie’. Je selectie blijft in deze browser bewaard.</p></div></div>
      <div className="how-step"><Check size={23} strokeWidth={1.2} /><div><h3>Reserveer je selectie</h3><p>Open ‘Mijn selectie’, controleer de beschikbare objecten en vul je gegevens in. Na je reservering betaal je via overschrijving.</p></div></div>
      <div className="how-step"><ArrowUpRight size={23} strokeWidth={1.2} /><div><h3>Kom langs in Aalter</h3><p>Katrien spreekt na betaling met je af wanneer je je bestelling komt ophalen.</p><a className="text-link" href="/afhalen">Afhalen en contact <ArrowUpRight size={16} /></a></div></div>
      <button className="primary-button" onClick={() => setPanel(null)}>Verder kijken<ArrowUpRight size={17} /></button>
    </Dialog>}
    {panel === 'contact' && <Dialog title="Contact met Katrien" onClose={() => setPanel(null)} className="info-dialog">
      <h2>Contact</h2>
      <p>Een vraag over een object, je bestelling of een bezoek aan LOTHUUS? Mail of bel Katrien.</p>
      <div className="contact-links">
        <a className="text-link" href="mailto:katrien@lothuus.be">katrien@lothuus.be <ArrowUpRight size={16} aria-hidden="true" /></a>
        <a className="text-link" href="tel:+32475478989">0475 / 47 89 89 <ArrowUpRight size={16} aria-hidden="true" /></a>
      </div>
    </Dialog>}
  </>;
}
