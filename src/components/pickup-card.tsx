"use client";

import Image from 'next/image';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { pickupCollectionHashes } from '@/lib/collection';

export function pickupPlacements(count: number, columns: number, cell: number, focused: boolean) {
  const lastRow = Math.floor((count - 1) / columns);
  if (focused || cell <= 0 || lastRow < 1) return [];
  // The entrance projection uses the first eight rows of the full collection.
  const firstRow = Math.min(8, lastRow);
  const secondRow = Math.min(24, Math.floor(lastRow * .55));
  const rows = secondRow >= firstRow + 8 ? [firstRow, secondRow] : [firstRow];
  const span = Math.min(3, columns);
  return rows.map((row, i) => ({
    row,
    span,
    height: Math.max(cell, 140),
    beforeIndex: row * columns - i * span,
    hash: pickupCollectionHashes[i],
  }));
}

export function PickupCard({ hash }: { hash: typeof pickupCollectionHashes[number] }) {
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

  return <Link ref={link} id={hash.slice(1)} href="/afhalen" prefetch={false} className="pickup-card"
    onNavigate={() => window.history.replaceState(window.history.state, '', hash)}>
    <span className="pickup-card-photo">
      <Image src="/afhalen/koffie.webp" alt="" fill sizes="(max-width: 500px) 150px, 240px" loading="lazy" />
    </span>
    <span className="pickup-card-copy">
      <strong>Kom mo gezellig bie mien <span>THUUS in LO</span></strong>
      <span className="pickup-card-action">Meer over afhalen <ArrowUpRight aria-hidden="true" size={15} /></span>
    </span>
  </Link>;
}
