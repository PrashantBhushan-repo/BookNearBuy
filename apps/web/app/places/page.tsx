import { PHYSICAL_KINDS, type ProviderSummary } from '@booknearbuy/shared';
import { Button, EmptyState, ErrorState, NavTabs, cn, formatDistance } from '@booknearbuy/ui';
import { MapPinOff } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { CONTAINER } from '../../lib/layout';
import {
  KIND_LABEL,
  KIND_PLURAL,
  nearbyPlaces,
  originQuery,
  resolveOrigin,
  type Origin,
  type PlaceKind,
} from '../../lib/places';
import { ReturnToSavedOrigin, UseMyLocation } from './origin-controls';
import { PlacesCredit, VerifiedLine } from './place-parts';

export const metadata: Metadata = {
  title: 'Libraries and bookshops near you',
  description: 'Public libraries, bookshops and book stalls in India, nearest first.',
};
export const dynamic = 'force-dynamic';

const RADIUS_METRES = 10_000;
const LIMIT = 30;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

function readKind(value: string | undefined): PlaceKind | undefined {
  return (PHYSICAL_KINDS as readonly string[]).includes(value ?? '')
    ? (value as PlaceKind)
    : undefined;
}

function listHref(origin: Origin, kind?: PlaceKind): string {
  const query = [originQuery(origin), kind ? `kind=${kind}` : ''].filter(Boolean).join('&');
  return query ? `/places?${query}` : '/places';
}

export default async function PlacesPage({ searchParams }: PageProps<'/places'>) {
  const raw = await searchParams;
  const pin = first(raw.pin)?.trim();
  const near = first(raw.near);
  const kind = readKind(first(raw.kind));
  const { origin, pinNotFound } = await resolveOrigin({ pin, near });
  const result = await nearbyPlaces(origin, { kind, radius: RADIUS_METRES, limit: LIMIT });

  const total = result ? Object.values(result.counts).reduce((sum, n) => sum + n, 0) : 0;
  const tabs = [
    { href: listHref(origin), label: `All (${total})`, current: !kind },
    ...PHYSICAL_KINDS.filter((k) => (result?.counts[k] ?? 0) > 0 || k === kind).map((k) => ({
      href: listHref(origin, k),
      label: `${KIND_PLURAL[k]} (${result?.counts[k] ?? 0})`,
      current: k === kind,
    })),
  ];
  const shown = kind ? (result?.counts[kind] ?? 0) : total;

  return (
    <div className={cn(CONTAINER, 'py-10')}>
      {!pin && !near && <ReturnToSavedOrigin />}

      <header className="grid gap-6 border-b border-rule pb-6 lg:grid-cols-[1fr_auto] lg:items-end">
        <div>
          <p className="label-caps text-ink-soft">Within 10 km of {origin.label}</p>
          <h1 className="mt-1 font-display text-2xl tracking-tight sm:text-3xl">
            Libraries and bookshops near you
          </h1>
          <p className="mt-2 max-w-prose text-sm text-ink-soft">
            Nearest first, measured in a straight line
            {origin.from === 'pincode' && ` from the middle of PIN code ${origin.pincode}`}
            {origin.from === 'device' && ' from your location, rounded to about 100 metres'}
            {origin.from === 'default' && '. Type your PIN code to measure from home'}.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <form action="/places" method="get" className="flex items-end gap-2">
            {kind && <input type="hidden" name="kind" value={kind} />}
            <div className="flex flex-col gap-1">
              <label htmlFor="places-pin" className="text-sm font-medium text-ink">
                PIN code
              </label>
              <input
                id="places-pin"
                name="pin"
                inputMode="numeric"
                pattern="[1-9][0-9]{5}"
                maxLength={6}
                required
                defaultValue={origin.pincode ?? ''}
                placeholder="440012"
                autoComplete="postal-code"
                className="h-10 w-28 rounded-xs border border-rule-strong bg-card px-3 tabular text-ink"
              />
            </div>
            <Button type="submit">Show places</Button>
          </form>
          <UseMyLocation />
        </div>
      </header>

      {pinNotFound && (
        <p role="alert" className="mt-4 text-sm text-sale-ink">
          We could not find PIN code {pinNotFound}, so these are measured from {origin.label}. Check
          the digits on a letter or a bill.
        </p>
      )}

      {result === null ? (
        <ErrorState title="The list of places is not answering" className="mt-6">
          <p>Nothing is wrong on your side. Try again in a minute.</p>
        </ErrorState>
      ) : (
        <>
          <NavTabs label="Kind of place" tabs={tabs} className="mt-6" />
          {result.providers.length === 0 ? (
            <EmptyState
              icon={MapPinOff}
              title={`No ${kind ? KIND_PLURAL[kind].toLowerCase() : 'libraries or bookshops'} within 10 km`}
              className="mt-2"
            >
              <p>
                Our list comes from OpenStreetMap, where volunteers add places one by one, so small
                shops are often missing. Try a PIN code in the nearest town.
              </p>
            </EmptyState>
          ) : (
            <>
              <ol className="border-b border-rule">
                {result.providers.map((place) => (
                  <PlaceRow key={place.id} place={place} origin={origin} />
                ))}
              </ol>
              {shown > result.providers.length && (
                <p className="mt-3 text-sm text-ink-soft">
                  Showing the nearest {result.providers.length} of {shown}.
                </p>
              )}
            </>
          )}
        </>
      )}

      <PlacesCredit className="mt-10" />
    </div>
  );
}

function PlaceRow({ place, origin }: { place: ProviderSummary; origin: Origin }) {
  const query = originQuery(origin);
  const where = [place.area, place.city].filter(Boolean).join(', ');
  const kind = place.kind as PlaceKind;

  return (
    <li className="border-t border-rule">
      <article className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 py-4">
        <div className="min-w-0">
          <p className="label-caps text-ink-soft">{KIND_LABEL[kind] ?? place.kind}</p>
          <h2 className="font-display text-lg leading-snug">
            <Link
              href={`/places/${place.slug}${query ? `?${query}` : ''}`}
              className="text-ink hover:underline hover:underline-offset-4"
            >
              {place.name}
            </Link>
          </h2>
          {where && <p className="text-sm text-ink-soft">{where}</p>}
        </div>
        {place.distanceMeters !== null && (
          <p className="tabular self-center text-right text-base font-semibold text-ink">
            {formatDistance(place.distanceMeters / 1000)}
            <span className="sr-only"> away</span>
          </p>
        )}
        <VerifiedLine place={place} className="col-span-2" />
      </article>
    </li>
  );
}
