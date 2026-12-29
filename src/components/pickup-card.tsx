"use client";

import Image from 'next/image';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { pickupCollectionHashes } from '@/lib/collection';

const cards = [
  { title: 'Kom mo gezellig bie mien THUUS in LO', action: 'Afhalen bij LOTHUUS', image: '/afhalen/koffie.webp', variant: 'coffee' },
  { title: 'Je bestelling afhalen', action: 'Afspraak, adres en route', image: '/afhalen/inkom.webp', variant: 'hall' },
  { title: 'Kijk binnen bij LOTHUUS', action: 'Meer over je bezoek', image: '/afhalen/piano.webp', variant: 'piano' },
] as const;

export function pickupPlacements(count: number, columns: number, cell: number, focused: boolean) {
  const lastRow = Math.floor((count - 1) / columns);
  if (focused || cell <= 0 || lastRow < 1) return [];
  // The entrance projection uses the first eight rows of the full collection.
  const firstRow = Math.min(8, lastRow);
  const middleRow = Math.min(23, Math.floor(lastRow * .48));
  const finalRow = Math.min(40, Math.floor(lastRow * .78));
  const rows = [firstRow];
  if (middleRow >= firstRow + 8) rows.push(middleRow);
  if (rows.length === 2 && finalRow >= middleRow + 8) rows.push(finalRow);

  const span = Math.min(3, columns);
  const rightColumn = columns - span;
  const startColumns = [0, Math.floor(rightColumn / 2), rightColumn];
  return rows.map((row, i) => ({
    row,
    column: startColumns[i],
    span,
    height: Math.max(cell, 140),
    beforeIndex: row * columns + startColumns[i] - i * span,
    hash: pickupCollectionHashes[i],
  }));
}

export function PickupCard({ hash }: { hash: typeof pickupCollectionHashes[number] }) {
  const { title, action, image, variant } = cards[pickupCollectionHashes.indexOf(hash)];
  const link = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    let frame = 0;
    let timer = 0;
    let observer: ResizeObserver | undefined;

    function stop() {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      observer?.disconnect();
    }

    function restore() {
      stop();
      const target = link.current;
      if (window.location.hash !== hash || !target) return;

      function bringIntoView() {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          if (window.location.hash !== hash || !target?.isConnected) return;
          const { top, bottom } = target.getBoundingClientRect();
          if (top < 72 || bottom > window.innerHeight) {
            target.scrollIntoView({ block: 'center', behavior: 'instant' });
          }
          if (document.activeElement !== target) target.focus({ preventScroll: true });
        });
      }

      // On return the grid can still be growing as the full catalogue replaces
      // the initial tiles. Retry while the grid's animated height settles.
      const grid = target.closest('.mosaic-fluid, .mosaic-native');
      if (grid) {
        observer = new ResizeObserver(bringIntoView);
        observer.observe(grid);
        timer = window.setTimeout(stop, 1400);
      }
      bringIntoView();
    }

    restore();
    window.addEventListener('hashchange', restore);
    window.addEventListener('popstate', restore);
    window.addEventListener('pageshow', restore);
    window.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('pointerdown', stop, { passive: true });
    window.addEventListener('keydown', stop);
    return () => {
      stop();
      window.removeEventListener('hashchange', restore);
      window.removeEventListener('popstate', restore);
      window.removeEventListener('pageshow', restore);
      window.removeEventListener('wheel', stop);
      window.removeEventListener('pointerdown', stop);
      window.removeEventListener('keydown', stop);
    };
  }, [hash]);

  return <Link ref={link} id={hash.slice(1)} href={`/afhalen?van=${pickupCollectionHashes.indexOf(hash) + 1}`} prefetch={false} className="pickup-card" data-variant={variant}
    onNavigate={() => window.history.replaceState(window.history.state, '', hash)}>
    <span className="pickup-card-photo">
      <Image src={image} alt="" fill sizes="(max-width: 500px) 150px, 240px" loading="lazy" />
    </span>
    <span className="pickup-card-copy">
      <strong>{title}</strong>
      <span className="pickup-card-action">{action} <ArrowUpRight aria-hidden="true" size={15} /></span>
    </span>
  </Link>;
}
