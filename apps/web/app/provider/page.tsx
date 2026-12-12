import {
  OFFER_STALE_AFTER_HOURS,
  type Claim,
  type ManagedPlace,
  type OutboundReport,
  type StockImport,
  type WebhookSettings,
} from '@booknearbuy/shared';
import { Button, NavTabs, cn, formatAge, isStale } from '@booknearbuy/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { CONTAINER } from '../../lib/layout';
import {
  findPlacesToClaim,
  getPlaceOffers,
  getStockImports,
  getPlaceVisits,
  getWebhookSettings,
  getPortal,
  getSignedInAccount,
  type PlaceMatch,
} from '../../lib/session';
import { ClaimPlaceForm, NewPlaceForm } from './claim-forms';
import { AddOfferForm, ConfirmAllButton, OfferRow } from './offer-forms';
import { StockImportList, StockUploadForm } from './stock-upload';
import { WebhookConnect } from './webhook-settings';

export const metadata: Metadata = { title: 'For shops and libraries' };
export const dynamic = 'force-dynamic';

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

const KIND_LABEL: Record<string, string> = {
  library: 'Library',
  bookstore: 'Bookshop',
  stall: 'Book stall',
};

export default async function ProviderPortalPage({ searchParams }: PageProps<'/provider'>) {
  const raw = await searchParams;
  const account = await getSignedInAccount();
  if (!account) return <SignedOut />;

  const portal = await getPortal();
  if (!portal) return <Unavailable />;

  if (portal.places.length === 0) {
    const q = first(raw.q)?.trim().slice(0, 100);
    const pin = first(raw.pin)?.trim();
    const matches =
      q && q.length >= 2
        ? await findPlacesToClaim(q, /^\d{6}$/.test(pin ?? '') ? pin : undefined)
        : null;
    return <ClaimStart claims={portal.claims} q={q} pin={pin} matches={matches} />;
  }

  const chosen =
    portal.places.find((p) => p.id === first(raw.place)) ?? (portal.places[0] as ManagedPlace);
  const q = first(raw.q)?.trim().slice(0, 100) || undefined;
  const page = Math.max(1, Math.min(500, Number(first(raw.page)) || 1));
  const [offers, imports, webhook, visits] = await Promise.all([
    getPlaceOffers(chosen.id, { q, page }),
    getStockImports(chosen.id),
    getWebhookSettings(chosen.id),
    getPlaceVisits(chosen.id),
  ]);
  return (
    <Dashboard
      places={portal.places}
      place={chosen}
      offers={offers}
      imports={imports ?? []}
      webhook={webhook}
      visits={visits}
      q={q}
      page={page}
    />
  );
}

function Intro() {
  return (
    <>
      <p className="label-caps text-ink-soft">For shops and libraries</p>
      <h1 className="mt-1 font-display text-2xl tracking-tight sm:text-3xl">
        Tell families nearby which children&rsquo;s books you have
      </h1>
      <p className="mt-3 max-w-prose text-ink-soft">
        Parents and teachers search BookNearBuy for a book and see every place that has it, nearest
        first. List your books and prices here: it is free, we never take orders or payments, and
        families come to you or call you.
      </p>
    </>
  );
}

function SignedOut() {
  return (
    <div className={cn(CONTAINER, 'max-w-2xl py-10')}>
      <Intro />
      <ol className="mt-8 grid gap-4 border-t border-rule pt-6 text-sm sm:grid-cols-3">
        {[
          ['Create an account', 'With the email you use for the shop.'],
          ['Find your place', 'Most libraries and bookshops are already on our map.'],
          ['We check, you list', 'We call the number on your board, then you add books.'],
        ].map(([title, text], index) => (
          <li key={title}>
            <span className="font-display text-xl text-accent-ink tabular">{index + 1}</span>
            <p className="mt-1 font-medium text-ink">{title}</p>
            <p className="text-ink-soft">{text}</p>
          </li>
        ))}
      </ol>
      <div className="mt-8 flex flex-wrap gap-3">
        <Button asChild>
          <Link href="/signup">Create an account</Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href="/login?next=/provider">Sign in</Link>
        </Button>
      </div>
    </div>
  );
}

function Unavailable() {
  return (
    <div className={cn(CONTAINER, 'max-w-2xl py-10')}>
      <h1 className="font-display text-2xl tracking-tight">The portal is not answering</h1>
      <p className="mt-3 text-ink-soft">Nothing is wrong on your side. Try again in a minute.</p>
    </div>
  );
}

const CLAIM_STATUS: Record<Claim['status'], string> = {
  pending: 'Waiting for us to check',
  approved: 'Approved',
  rejected: 'Not approved',
};

function ClaimStart({
  claims,
  q,
  pin,
  matches,
}: {
  claims: Claim[];
  q?: string;
  pin?: string;
  matches: PlaceMatch[] | null;
}) {
  const pendingIds = new Set(claims.filter((c) => c.status === 'pending').map((c) => c.providerId));
  return (
    <div className={cn(CONTAINER, 'max-w-2xl py-10')}>
      <Intro />

      {claims.length > 0 && (
        <section aria-labelledby="your-requests" className="mt-8">
          <h2 id="your-requests" className="font-display text-lg">
            Your requests
          </h2>
          <ul className="mt-2 border-t border-rule">
            {claims.map((claim) => (
              <li key={claim.id} className="border-b border-rule py-3">
                <p className="font-medium text-ink">
                  {claim.placeName}
                  {claim.placeArea && <span className="text-ink-soft"> · {claim.placeArea}</span>}
                </p>
                <p className="text-sm text-ink-soft">
                  {CLAIM_STATUS[claim.status]}, sent{' '}
                  {formatAge(new Date(claim.createdAt), new Date())}
                  {claim.reason && `: ${claim.reason}`}
                </p>
              </li>
            ))}
          </ul>
          {claims.some((c) => c.status === 'pending') && (
            <p className="mt-3 text-sm text-ink-soft">
              We call the phone number listed for the place to check it is yours, usually within two
              working days. Then this page becomes your list of books.
            </p>
          )}
        </section>
      )}

      <section aria-labelledby="find-place" className="mt-10">
        <h2 id="find-place" className="font-display text-lg">
          Find your place
        </h2>
        <form action="/provider" method="get" className="mt-3 flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <label htmlFor="claim-q" className="text-sm font-medium text-ink">
              Name
            </label>
            <input
              id="claim-q"
              name="q"
              required
              minLength={2}
              defaultValue={q}
              placeholder="Book World"
              className="h-10 w-56 rounded-xs border border-rule-strong bg-card px-3 text-ink"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="claim-pin" className="text-sm font-medium text-ink">
              PIN code
            </label>
            <input
              id="claim-pin"
              name="pin"
              inputMode="numeric"
              maxLength={6}
              defaultValue={pin}
              placeholder="440010"
              className="h-10 w-28 rounded-xs border border-rule-strong bg-card px-3 tabular text-ink"
            />
          </div>
          <Button type="submit">Search</Button>
        </form>

        {matches && (
          <ul className="mt-4 border-t border-rule">
            {matches.length === 0 && (
              <li className="py-4 text-sm text-ink-soft">
                No place called &ldquo;{q}&rdquo;. Try one word of the name, or add your place
                below.
              </li>
            )}
            {matches.map((place) => (
              <li key={place.id} className="border-b border-rule py-3">
                <p className="font-medium text-ink">{place.name}</p>
                <p className="text-sm text-ink-soft">
                  {[KIND_LABEL[place.kind] ?? place.kind, place.area, place.city]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <div className="mt-2">
                  {pendingIds.has(place.id) ? (
                    <p className="text-sm text-ink-soft">Request sent; we will be in touch.</p>
                  ) : (
                    <ClaimPlaceForm providerId={place.id} name={place.name} />
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="new-place" className="mt-10 border-t border-rule pt-6">
        <h2 id="new-place" className="font-display text-lg">
          My place is not listed
        </h2>
        <p className="mt-1 mb-4 text-sm text-ink-soft">
          Tell us about it. Once we have checked it, it appears on BookNearBuy for families nearby.
        </p>
        <NewPlaceForm />
      </section>
    </div>
  );
}

function Dashboard({
  places,
  place,
  offers,
  imports,
  webhook,
  visits,
  q,
  page,
}: {
  places: ManagedPlace[];
  place: ManagedPlace;
  offers: Awaited<ReturnType<typeof getPlaceOffers>>;
  imports: StockImport[];
  webhook: WebhookSettings | null;
  visits: OutboundReport | null;
  q?: string;
  page: number;
}) {
  const now = new Date();
  const oldest = place.oldestVerifiedAt ? new Date(place.oldestVerifiedAt) : null;
  const needsCheck = oldest ? isStale(oldest, OFFER_STALE_AFTER_HOURS, now) : false;
  const pages = offers ? Math.max(1, Math.ceil(offers.total / offers.pageSize)) : 1;
  const href = (extra: Record<string, string | undefined>) => {
    const params = new URLSearchParams();
    if (places.length > 1) params.set('place', place.id);
    for (const [key, value] of Object.entries(extra)) if (value) params.set(key, value);
    const text = params.toString();
    return text ? `/provider?${text}` : '/provider';
  };

  return (
    <div className={cn(CONTAINER, 'max-w-2xl py-8')}>
      {places.length > 1 && (
        <NavTabs
          label="Your places"
          className="mb-6"
          tabs={places.map((p) => ({
            href: `/provider?place=${p.id}`,
            label: p.name,
            current: p.id === place.id,
          }))}
        />
      )}
      <p className="label-caps text-ink-soft">
        Your {KIND_LABEL[place.kind]?.toLowerCase() ?? 'place'}
      </p>
      <h1 className="mt-1 font-display text-2xl tracking-tight">{place.name}</h1>
      <p className="text-sm text-ink-soft">
        {[place.area, place.city].filter(Boolean).join(', ')}
        {' · '}
        {place.offerCount === 1 ? '1 book listed' : `${place.offerCount} books listed`} ·{' '}
        <Link
          href={`/places/${place.slug}`}
          className="text-accent-ink underline underline-offset-4"
        >
          See it as families do
        </Link>
      </p>

      {oldest && (
        <div
          className={cn(
            'mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xs border px-4 py-3',
            needsCheck ? 'border-stale-ink/40 bg-stale-wash' : 'border-rule',
          )}
        >
          <p className={cn('text-sm', needsCheck ? 'text-stale-ink' : 'text-ink-soft')}>
            {needsCheck
              ? `Some prices were last checked ${formatAge(oldest, now)}. Families see them as “may have changed”.`
              : `All prices checked within the last week (oldest ${formatAge(oldest, now)}).`}
          </p>
          <ConfirmAllButton providerId={place.id} count={place.offerCount} />
        </div>
      )}

      {visits && <SentYourWay visits={visits} online={place.kind.startsWith('online')} />}

      <div className="mt-6">
        <AddOfferForm providerId={place.id} />
      </div>

      <section aria-labelledby="stock-file" className="mt-8">
        <h2 id="stock-file" className="font-display text-lg">
          Many books at once
        </h2>
        <p className="mt-1 mb-3 text-sm text-ink-soft">
          Export your stock from your billing software or Excel and upload it here. Prices you send
          again unchanged keep their date; only “last checked” moves on.
        </p>
        <StockUploadForm providerId={place.id} />
        <StockImportList imports={imports} />
      </section>

      {webhook && (
        <section aria-labelledby="connect" className="mt-8">
          <h2 id="connect" className="font-display text-lg">
            Connect your shop&rsquo;s system
          </h2>
          <div className="mt-2">
            <WebhookConnect providerId={place.id} settings={webhook} />
          </div>
        </section>
      )}

      <section aria-labelledby="listings" className="mt-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="listings" className="font-display text-lg">
            Your books
          </h2>
          <form action="/provider" method="get" className="flex items-end gap-2">
            {places.length > 1 && <input type="hidden" name="place" value={place.id} />}
            <label htmlFor="offer-q" className="sr-only">
              Find in your books
            </label>
            <input
              id="offer-q"
              name="q"
              defaultValue={q}
              placeholder="Title or ISBN"
              className="h-10 w-44 rounded-xs border border-rule-strong bg-card px-3 text-sm text-ink"
            />
            <Button type="submit" variant="secondary">
              Find
            </Button>
          </form>
        </div>

        {!offers ? (
          <p className="mt-4 text-sm text-ink-soft">Your list is not answering; try again soon.</p>
        ) : offers.offers.length === 0 ? (
          <p className="mt-4 border-t border-rule py-4 text-sm text-ink-soft">
            {q
              ? `None of your books match “${q}”.`
              : 'No books yet. Add the first one above: the ISBN is enough to find it.'}
          </p>
        ) : (
          <ul className="mt-2 border-t border-rule">
            {offers.offers.map((offer) => (
              <OfferRow key={offer.id} providerId={place.id} offer={offer} />
            ))}
          </ul>
        )}

        {pages > 1 && (
          <nav aria-label="Pages of your books" className="mt-4 flex justify-between text-sm">
            {page > 1 ? (
              <Link
                href={href({ q, page: String(page - 1) })}
                className="text-accent-ink underline underline-offset-4"
              >
                Previous page
              </Link>
            ) : (
              <span />
            )}
            {page < pages && (
              <Link
                href={href({ q, page: String(page + 1) })}
                className="text-accent-ink underline underline-offset-4"
              >
                Next page
              </Link>
            )}
          </nav>
        )}
      </section>
    </div>
  );
}

/**
 * Families we sent to this place in the last 30 days (N7). Only totals exist: we never know
 * who clicked, so there is nothing about a person to show.
 */
function SentYourWay({ visits, online }: { visits: OutboundReport; online: boolean }) {
  const total = visits.directions + visits.website;
  return (
    <section aria-labelledby="sent-your-way" className="mt-6 border-t border-rule pt-5">
      <h2 id="sent-your-way" className="font-display text-lg">
        Sent your way, last {visits.days} days
      </h2>
      {total === 0 ? (
        <p className="mt-1 text-sm text-ink-soft">
          No families yet. When someone picks your shelf on a book page and taps
          {online ? ' “Go to seller”' : ' “Directions”'}, it is counted here.
        </p>
      ) : (
        <>
          <p className="mt-1 text-sm text-ink">
            <span className="font-display text-xl tabular">{total}</span>{' '}
            {total === 1 ? 'family' : 'families'}:{' '}
            {[
              visits.directions > 0 && `${visits.directions} asked for directions`,
              visits.website > 0 && `${visits.website} went to your website`,
            ]
              .filter(Boolean)
              .join(', ')}
            .
          </p>
          {visits.books.length > 0 && (
            <ol className="mt-3 divide-y divide-rule border-y border-rule text-sm">
              {visits.books.map((book) => (
                <li
                  key={book.workSlug + (book.isbn13 ?? '')}
                  className="flex justify-between gap-4 py-2"
                >
                  <Link
                    href={`/books/${book.workSlug}`}
                    className="text-ink underline-offset-4 hover:underline"
                  >
                    {book.title}
                  </Link>
                  <span className="text-ink-soft tabular">{book.clicks}</span>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
      <p className="mt-2 text-xs text-ink-soft">
        Counts only, updated every {visits.updatedEveryMinutes} minutes. We never record who
        clicked.
      </p>
    </section>
  );
}
