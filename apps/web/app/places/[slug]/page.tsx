import { cn, formatDistance } from '@booknearbuy/ui';
import { ArrowLeft, ExternalLink, Navigation, Phone } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { CONTAINER } from '../../../lib/layout';
import {
  PROVIDER_KIND_LABEL,
  directionsUrl,
  mapUrl,
  originQuery,
  placeBySlug,
  resolveOrigin,
} from '../../../lib/places';
import { PlacesCredit, VerifiedLine, sourceName } from '../place-parts';

export const dynamic = 'force-dynamic';

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export async function generateMetadata({ params }: PageProps<'/places/[slug]'>): Promise<Metadata> {
  const place = await placeBySlug((await params).slug);
  if (!place) return { title: 'Place not found' };
  const where = [place.area, place.city].filter(Boolean).join(', ');
  return { title: where ? `${place.name}, ${where}` : place.name };
}

export default async function PlacePage({ params, searchParams }: PageProps<'/places/[slug]'>) {
  const { slug } = await params;
  const raw = await searchParams;
  const pin = first(raw.pin)?.trim();
  const near = first(raw.near);
  const chosen = pin || near ? (await resolveOrigin({ pin, near })).origin : undefined;
  const place = await placeBySlug(slug, chosen);
  if (!place) notFound();

  const back = chosen ? `/places?${originQuery(chosen)}` : '/places';
  const kind = PROVIDER_KIND_LABEL[place.kind];
  // Online sellers and rental services (added by partner feed syncs) have no shop to visit.
  const online =
    place.kind === 'online-new' || place.kind === 'online-used' || place.kind === 'rental';
  const address = [place.address, place.area, place.city, place.state, place.pincode]
    .filter(Boolean)
    .join(', ');
  const point =
    place.lat !== null && place.lng !== null ? { lat: place.lat, lng: place.lng } : null;
  const action =
    'inline-flex items-center gap-1.5 text-sm text-accent-ink underline underline-offset-4';

  const rows: [string, ReactNode][] = [];
  if (address) rows.push(['Address', address]);
  if (place.distanceMeters !== null && chosen)
    rows.push([
      'Distance',
      <span key="d" className="tabular">
        {formatDistance(place.distanceMeters / 1000)} in a straight line from {chosen.label}
      </span>,
    ]);
  if (place.openingHours)
    rows.push([
      'Opening hours',
      <span key="h" className="font-mono text-sm">
        {place.openingHours}
      </span>,
    ]);
  if (place.phone)
    rows.push([
      'Phone',
      <a key="p" href={`tel:${place.phone.replace(/[^\d+]/g, '')}`} className={action}>
        <Phone aria-hidden className="size-3.5" />
        {place.phone}
      </a>,
    ]);
  if (place.website)
    rows.push([
      'Website',
      <a key="w" href={place.website} rel="noopener nofollow" className={cn(action, 'break-all')}>
        {place.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
        <ExternalLink aria-hidden className="size-3.5 shrink-0" />
      </a>,
    ]);

  return (
    <div className={cn(CONTAINER, 'py-10')}>
      <Link
        href={back}
        className="inline-flex items-center gap-1 text-sm text-ink-soft hover:text-ink"
      >
        <ArrowLeft aria-hidden className="size-4" />
        All places near {chosen?.label ?? 'you'}
      </Link>

      <article className="mt-6 max-w-2xl rounded-xs border border-rule bg-card px-5 pt-4 pb-6 sm:px-6">
        <p className="label-caps text-ink-soft">{kind}</p>
        <h1 className="mt-1 font-display text-2xl leading-tight tracking-tight sm:text-3xl">
          {place.name}
        </h1>

        {rows.length > 0 ? (
          <dl className="mt-5 divide-y divide-rule border-y border-rule">
            {rows.map(([label, value]) => (
              <div key={label} className="grid gap-1 py-3 sm:grid-cols-[9rem_1fr] sm:gap-4">
                <dt className="label-caps pt-0.5 text-ink-soft">{label}</dt>
                <dd className="text-ink">{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="mt-4 text-sm text-ink-soft">
            {sourceName(place.source)} has no address, hours or phone number for this place yet.
          </p>
        )}

        {point && (
          <div className="mt-5 flex flex-wrap gap-x-6 gap-y-3">
            <a href={directionsUrl(point)} rel="noopener" className={action}>
              <Navigation aria-hidden className="size-3.5" />
              Directions on OpenStreetMap
            </a>
            <a href={mapUrl(point)} rel="noopener" className={action}>
              See it on the map
            </a>
          </div>
        )}

        {/* The details list already ends in a rule; draw one only after the links or the plain note. */}
        <div className={cn('pt-4', (point || rows.length === 0) && 'mt-6 border-t border-rule')}>
          <p className="text-sm text-ink-soft">
            {online
              ? 'An online seller: there is no shop to visit. We read its prices from a feed it sends us; each book page shows how fresh they are.'
              : 'We have not checked which books are here. Call before you go: hours and stock change.'}
          </p>
          <VerifiedLine place={place} className="mt-2" />
          {place.sourceUrl && (
            <p className="mt-1 text-xs text-ink-soft">
              Wrong or closed?{' '}
              <a
                href={place.sourceUrl}
                rel="noopener"
                className="text-accent-ink underline underline-offset-4"
              >
                Correct it on {sourceName(place.source)}
              </a>
              . Corrections reach this list the next time we import its data.
            </p>
          )}
        </div>
      </article>

      <PlacesCredit className="mt-10" />
    </div>
  );
}
