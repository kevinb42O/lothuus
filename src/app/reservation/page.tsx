'use client';
import { useEffect, useState } from 'react';
import { pickupCollectionHash } from '@/lib/collection';
import { ReservationConfirmation, type ReservationResult } from '@/components/reservation';
export default function ReservationPage() {
  const [result, setResult] = useState<ReservationResult | null>(null); const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let controller: AbortController | undefined;
    const load = async () => {
      controller?.abort(); controller = new AbortController(); const request = controller;
      const token = window.location.hash.slice(1);
      setResult(null); setError('');
      if (!/^[a-f0-9]{64}$/.test(token)) { setError('Open de privélink uit je bevestigingsmail om je bestelling te bekijken.'); return; }
      // The fragment is never sent to the server. Keeping it preserves reloads and bookmarks.
      try {
        const response = await fetch('/api/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'status', token }), signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]) });
        const body = await response.json(); if (!response.ok) {
          if (response.status === 404) {
            if (!request.signal.aborted) setError('We vinden deze bestelling niet. Controleer de link uit je bevestigingsmail.');
            return;
          }
          throw new Error();
        }
        if (!request.signal.aborted) setResult({ ...body, token });
      } catch { if (!request.signal.aborted) setError('Je bestelling kon niet worden geladen. Probeer opnieuw.'); }
    };
    const changed = () => { void load(); };
    void load(); window.addEventListener('hashchange', changed);
    return () => { controller?.abort(); window.removeEventListener('hashchange', changed); };
  }, [retry]);
  return <main className="reservation-page"><a className="wordmark" href={`/${pickupCollectionHash}`}><b>LO</b><span>THUUS</span></a>{result ? <><ReservationConfirmation result={result} standalone /><a className="text-link" href={`/${pickupCollectionHash}`}>Terug naar de collectie</a></> : error ? <><h1>Je reservering</h1><p role="alert">{error}</p><button type="button" className="text-link" onClick={() => setRetry(value => value + 1)}>Opnieuw proberen</button><a className="text-link" href={`/${pickupCollectionHash}`}>Terug naar de collectie</a></> : <p role="status">Reservering ophalen…</p>}</main>;
}
