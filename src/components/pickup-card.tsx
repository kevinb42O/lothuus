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
    function restore() {
      if (window.location.hash !== hash) return;
      cancelAnimationFrame(frame);
      // The animated mosaic commits its measured position on the next frame.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          link.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
          link.current?.focus({ preventScroll: true });
        });
      });
    }
    restore();
    window.addEventListener('hashchange', restore);
    window.addEventListener('popstate', restore);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('hashchange', restore);
      window.removeEventListener('popstate', restore);
    };
  }, [hash]);

  return <Link ref={link} id={hash.slice(1)} href="/afhalen" prefetch={false} className="pickup-card" data-variant={variant}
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
