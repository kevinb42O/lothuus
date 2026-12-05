import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { pickupCollectionHash } from '@/lib/collection';
import './pickup.css';

export const metadata: Metadata = {
  title: 'Afhalen bij LOTHUUS',
  description: 'Maak een afspraak met Katrien om je reservaties bij LOTHUUS in Aalter op te halen.',
  alternates: { canonical: '/afhalen' },
};

export default function PickupPage() {
  return <div className="pickup-page">
    <header className="pickup-header">
      <Link href="/" className="wordmark" aria-label="LOTHUUS, naar de startpagina"><b>LO</b><span>THUUS</span></Link>
      <Link href={`/${pickupCollectionHash}`} className="text-link"><ArrowLeft size={16} aria-hidden="true" /> Terug naar de collectie</Link>
    </header>
    <main>
      <div className="pickup-intro">
        <div className="pickup-intro-copy">
          <h1>Kom mo gezellig bie mien <span>THUUS in LO</span></h1>
          <p>Ik ontvang je graag in LOTHUUS om je aankopen op te halen. Zodra ik je betaling heb ontvangen, mail ik je persoonlijk om de afhaling af te spreken.</p>
          <h2>Maak een afhaalafspraak</h2>
          <p>Bel of mail me om een moment af te spreken. Je hebt na betaling maximaal drie maanden de tijd.</p>
          <address>
            <a href="mailto:katrien@lothuus.be">katrien@lothuus.be</a>
            <a href="tel:+32475478989">0475 / 47 89 89</a>
            <span>Lodorp 89, 9880 Aalter (pal tussen Brugge en Gent)<br />Op 3 minuutjes rijden van afrit Aalter.</span>
          </address>
        </div>
        <div className="pickup-intro-photo">
          <Image src="/afhalen/koffie.webp" alt="Twee kopjes koffie op de houten tafel bij LOTHUUS" fill preload sizes="(max-width: 700px) 92vw, 40vw" />
        </div>
      </div>
      <div className="pickup-visit">
        <div className="pickup-visit-copy">
          <p>Misschien vind je dan naast je aankopen nog andere schatten in de vele kamers van Lothuus. Zelfs mijn dressing is tijdelijk een winkeltje geworden.</p>
          <p>Vanaf de lente van 2027 zal de winkel officieel open gaan met een mooi verbouwde vintage-loft en zullen er vaste openingsdagen zijn.</p>
          <p>Tot dan trakteer ik je graag op koffie of thee. Als je dat leuk vindt, speel ik ook een live mini-concertje. Ik ben bovenal componiste, pianiste en zangeres.</p>
        </div>
        <div className="pickup-visit-photos">
          <Image src="/afhalen/inkom.webp" alt="De inkomhal van LOTHUUS met glasdeuren en een kroonluchter" width={840} height={1120} loading="lazy" sizes="(max-width: 700px) 45vw, 20vw" />
          <Image src="/afhalen/piano.webp" alt="De vleugelpiano in LOTHUUS" width={840} height={1120} loading="lazy" sizes="(max-width: 700px) 45vw, 20vw" />
        </div>
      </div>
    </main>
  </div>;
}
