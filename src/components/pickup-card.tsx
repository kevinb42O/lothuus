"use client";

import Image from 'next/image';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { pickupCollectionHash } from '@/lib/collection';

export function pickupPlacement(count: number, columns: number, cell: number, focused: boolean) {
  // Keep the first eight rows of the full collection available for the entrance projection.
  const row = Math.min(8, Math.floor((count - 1) / columns));
  return !focused && cell > 0 && row > 0 ? { row, span: Math.min(3, columns), height: Math.max(cell, 140) } : null;
}

export function PickupCard() {
  const link = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    let frame = 0;
    function restore() {
      if (window.location.hash !== pickupCollectionHash) return;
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
  }, []);

  return <Link ref={link} id={pickupCollectionHash.slice(1)} href="/afhalen" prefetch={false} className="pickup-card"
    onNavigate={() => window.history.replaceState(window.history.state, '', pickupCollectionHash)}>
    <span className="pickup-card-photo">
      <Image src="/afhalen/koffie.webp" alt="" fill sizes="(max-width: 500px) 140px, 220px" loading="lazy" />
    </span>
    <span className="pickup-card-copy">
      <span className="sr-only">Afhalen bij LOTHUUS. </span>
      <strong>Kom mo gezellig bie mien <span>THUUS in LO</span></strong>
      <ArrowUpRight aria-hidden="true" size={16} />
    </span>
  </Link>;
}
