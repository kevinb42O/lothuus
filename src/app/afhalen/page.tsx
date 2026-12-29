import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowDown, ArrowLeft, ArrowUpRight } from 'lucide-react';
import { pickupCollectionHashes } from '@/lib/collection';
import './pickup.css';

export const metadata: Metadata = {
  title: 'Afhalen bij LOTHUUS',
  description: 'Maak een afspraak met Katrien om je bestelling bij LOTHUUS in Aalter op te halen.',
  alternates: { canonical: '/afhalen' },
};

export default async function PickupPage({ searchParams }: { searchParams: Promise<{ van?: string | string[] }> }) {
  const { van } = await searchParams;
  const destination = pickupCollectionHashes.find((_, index) => String(index + 1) === van);
  const collectionHref = `/${destination ?? '#collectie'}`;

  return <div className="pickup-page">
    <header className="pickup-header">
      <Link href={collectionHref} className="wordmark" aria-label="LOTHUUS, naar de collectie"><b>LO</b><span>THUUS</span></Link>
      <Link href={collectionHref} className="text-link"><ArrowLeft size={16} aria-hidden="true" />Terug naar de collectie</Link>
    </header>
    <main>
      <section className="pickup-intro" aria-labelledby="pickup-title">
        <div className="pickup-intro-copy">
          <h1 id="pickup-title">Kom mo gezellig<br />bie mien <span>THUUS in LO</span></h1>
          <p>Ik ontvang je graag bij LOTHUUS om je bestelling op te halen. Er staat koffie of thee voor je klaar.</p>
          <a className="text-link" href="#afhaalafspraak">Afhalen en route <ArrowDown size={16} aria-hidden="true" /></a>
        </div>
        <div className="pickup-intro-photo">
          <Image src="/afhalen/koffie.webp" alt="Koffie aan tafel bij LOTHUUS" fill preload sizes="(max-width: 700px) 92vw, (max-width: 1200px) 43vw, 520px" />
        </div>
      </section>

      <section className="pickup-practical" id="afhaalafspraak" aria-labelledby="pickup-appointment">
        <div className="pickup-appointment">
          <h2 id="pickup-appointment">Afhalen op afspraak</h2>
          <p>Zodra ik je volledige betaling heb ontvangen, mail ik je persoonlijk om een moment af te spreken. Vanaf je betaling heb je maximaal drie maanden om je bestelling op te halen.</p>
          <div className="pickup-links">
            <a className="text-link" href="mailto:katrien@lothuus.be">Mail Katrien <ArrowUpRight size={16} aria-hidden="true" /></a>
            <a className="text-link" href="tel:+32475478989">0475 / 47 89 89 <ArrowUpRight size={16} aria-hidden="true" /></a>
          </div>
        </div>
        <div className="pickup-location">
          <h2>Hier vind je LOTHUUS</h2>
          <address>Lodorp 89, 9880 Aalter (Lotenhulle)</address>
          <p>Tussen Brugge en Gent, op drie minuten rijden van afrit Aalter.</p>
          <a className="text-link" href="https://www.google.com/maps/search/?api=1&amp;query=Lodorp%2089%2C%209880%20Aalter">Route naar LOTHUUS <ArrowUpRight size={16} aria-hidden="true" /></a>
        </div>
      </section>

      <section className="pickup-visit" aria-labelledby="pickup-visit-title">
        <div className="pickup-visit-copy">
          <h2 id="pickup-visit-title">Kijk gerust even binnen</h2>
          <p>Misschien vind je naast je aankoop nog andere schatten in de kamers van LOTHUUS. Zelfs mijn dressing is tijdelijk een winkeltje geworden.</p>
          <p>In de lente van 2027 opent de vintage-loft met vaste openingsdagen. Tot dan ontvang ik je graag op afspraak.</p>
          <p>Als je dat leuk vindt, speel ik ook een live mini-concertje. Mijn grootste passie blijft trouwens nog steeds muziek: componeren, piano spelen en zingen.</p>
          <Link className="text-link" href={collectionHref}><ArrowLeft size={16} aria-hidden="true" />Terug naar de collectie</Link>
        </div>
        <div className="pickup-visit-photos">
          <Image src="/afhalen/inkom.webp" alt="De inkomhal van LOTHUUS met glasdeuren en een kroonluchter" width={840} height={1120} sizes="(max-width: 700px) 44vw, (max-width: 1200px) 27vw, 315px" />
          <Image src="/afhalen/piano.webp" alt="De vleugelpiano in LOTHUUS" width={840} height={1120} sizes="(max-width: 700px) 40vw, (max-width: 1200px) 22vw, 260px" />
        </div>
      </section>
    </main>
  </div>;
}
