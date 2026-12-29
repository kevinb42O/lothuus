'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { adminApi } from '@/lib/admin-client';
import { observeFreshness } from '@/lib/client-refresh';
import type { UpdateTarget, WorkspaceUpdate } from '@/lib/updates/types';
import { readViewed, saveViewed } from '@/lib/updates/viewed';
import './updates.css';

export function useUpdates(authenticated: boolean | null) {
  const [updates, setUpdates] = useState<WorkspaceUpdate[]>([]);
  const [viewed, setViewed] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  const lastLoaded = useRef(0);
  const reload = useCallback(async (background = false) => {
    const request = ++generation.current;
    if (!background) { setLoading(true); setError(false); }
    try {
      const data: { updates: WorkspaceUpdate[] } = await adminApi('/api/updates');
      if (request !== generation.current) return;
      lastLoaded.current = Date.now();
      setUpdates(data.updates);
      setError(false);
    } catch { if (request === generation.current && !background) setError(true); }
    finally { if (request === generation.current) setLoading(false); }
  }, []);
  useEffect(() => {
    if (!authenticated) { lastLoaded.current = 0; setUpdates([]); setViewed([]); return; }
    setViewed(readViewed());
    void reload();
    return () => { ++generation.current; };
  }, [authenticated, reload]);
  useEffect(() => {
    if (!authenticated || loading) return;
    // Keep an open dashboard current on return without polling or hiding the list.
    return observeFreshness(() => reload(!!lastLoaded.current), () => lastLoaded.current, 300_000);
  }, [authenticated, loading, reload]);
  const markViewed = useCallback((ids: string[]) => {
    const saved = saveViewed(ids);
    setViewed(current => [...new Set([...current, ...saved])]);
  }, []);
  return { updates, viewed, loading, error, reload, markViewed };
}
export type UpdatesState = ReturnType<typeof useUpdates>;
const dateLabel = (date: string) => new Intl.DateTimeFormat('nl-BE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Brussels' }).format(new Date(`${date}T12:00:00Z`));

export function LatestUpdate({ state, onOpen }: { state: UpdatesState; onOpen: () => void }) {
  const latest = state.updates[0];
  if (!latest || state.error) return null;
  return <section className="au-latest" aria-label="Nieuw voor jou">
    <div><h2>Laatste update</h2><p><time dateTime={latest.date}>{dateLabel(latest.date)}</time>{!state.viewed.includes(latest.id) && <span className="au-new" title="Nieuw sinds je vorige bezoek aan Updates">Nieuw</span>}</p><h3>{latest.title}</h3></div>
    <button className="a-link" onClick={onOpen}>Alle updates bekijken<ArrowRight size={16} aria-hidden="true" /></button>
  </section>;
}

export function Updates({ state, onNavigate }: { state: UpdatesState; onNavigate: (target: UpdateTarget) => void }) {
  // Compare incoming messages with what was known at the start of this visit.
  const arrival = useRef<string[] | null>(null);
  const { updates, loading, error, viewed, markViewed } = state;
  useEffect(() => {
    if (loading || error || !updates.length) return;
    arrival.current ??= viewed;
    const unseen = updates.filter(update => !viewed.includes(update.id));
    if (unseen.length) markViewed(unseen.map(update => update.id));
  }, [loading, error, updates, viewed, markViewed]);
  const known = arrival.current ?? viewed;
  if (loading) return <p className="au-status" role="status">Updates laden…</p>;
  if (error) return <div className="au-status" role="alert"><p>De updates konden niet worden geladen.</p><button className="a-secondary" onClick={() => void state.reload()}>Opnieuw proberen</button></div>;
  if (!updates.length) return <p className="au-status">Zodra er iets nieuws is, lees je het hier.</p>;
  return <div className="au-list">{updates.map(update => <article className="au-entry" key={update.id} aria-labelledby={`update-${update.id}`}>
    <div className="au-meta"><time dateTime={update.date}>{dateLabel(update.date)}</time>{!known.includes(update.id) && <span className="au-new" title="Nieuw sinds je vorige bezoek aan Updates">Nieuw</span>}</div>
    <div className="au-copy"><h2 id={`update-${update.id}`}>{update.title}</h2>{update.body.map((paragraph, index) => <p key={index}>{paragraph}</p>)}{update.action && <button className="a-link" onClick={() => onNavigate(update.action!.target)}>{update.action.label}<ArrowRight size={16} aria-hidden="true" /></button>}</div>
  </article>)}</div>;
}
