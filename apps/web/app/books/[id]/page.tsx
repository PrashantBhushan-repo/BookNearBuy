import {
  BookCover,
  BookShelf,
  Button,
  ShelfBook,
  EmptyState,
  ProviderCard,
  cn,
  formatDistance,
  formatInr,
} from '@booknearbuy/ui';
import { outboundPath, type BookSummary } from '@booknearbuy/shared';
import { ArrowUpRight, Navigation, PackageSearch } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PreviewAction } from '../../../components/preview-action';
import { SampleNote } from '../../../components/sample-note';
import { BookViewBeacon } from '../../../components/activity';
import {
  bookAgeLabel,
  getBookView,
  relatedBooksFor,
  similarBooksFor,
  type BookView,
} from '../../../lib/books';
import {
  cheapestToOwn,
  groupByDistanceBand,
  nearest,
  offersFor,
  onlineOffers,
  type OfferView,
} from '../../../lib/catalogue';
import { CONTAINER } from '../../../lib/layout';
import { compareOffers, compareToViews } from '../../../lib/offers';
import { resolveOrigin, type Origin } from '../../../lib/places';
import { OriginSync } from '../../../components/origin-sync';
import { EditionPicker } from './edition-picker';
import { OfferTabs } from './offer-tabs';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: PageProps<'/books/[id]'>): Promise<Metadata> {
  const book = await getBookView((await params).id);
  return { title: book ? `${book.title} near you` : 'Book not found' };
}

/**
 * Real offers link to our own /r/:id, which counts the click as a daily total for the place and
 * redirects (N7). A new tab keeps the comparison open; no referrer reaches the place, because
 * this page's address can hold the family's PIN code. Sample offers only say what would happen.
 */
function OfferAction({ offer, sample }: { offer: OfferView; sample: boolean }) {
  const physical = offer.distanceKm !== undefined;
  const label = physical ? 'Directions' : 'Go to seller';
  const icon = physical ? <Navigation aria-hidden /> : <ArrowUpRight aria-hidden />;
  const variant = physical ? 'secondary' : 'primary';
  if (sample || !offer.id) {
    return (
      <PreviewAction
        size="sm"
        variant={variant}
        message={
          physical
            ? `This will open directions to ${offer.provider.name}.`
            : `This will take you to ${offer.provider.name} to buy it.`
        }
      >
        {icon}
        {label}
      </PreviewAction>
    );
  }
  return (
    <Button asChild size="sm" variant={variant}>
      <a
        href={outboundPath(offer.id)}
        target="_blank"
        rel="noopener noreferrer nofollow"
        aria-label={`${label}: ${offer.provider.name} (opens in a new tab)`}
      >
        {icon}
        {label}
      </a>
    </Button>
  );
}

function OfferCard({
  offer,
  isbn,
  now,
  flag,
  sample,
}: {
  offer: OfferView;
  isbn: string;
  now: Date;
  flag?: string;
  sample: boolean;
}) {
  return (
    <ProviderCard
      providerName={offer.provider.name}
      category={offer.provider.category}
      area={offer.provider.area}
      offerType={offer.type}
      price={offer.price}
      priceNote={offer.priceNote}
      deposit={offer.deposit}
      distanceKm={offer.distanceKm}
      travelMinutes={offer.travelMinutes}
      deliveryNote={offer.deliveryNote}
      condition={offer.condition}
      copiesAvailable={offer.copies}
      membershipNote={offer.type === 'borrow' ? offer.provider.membershipNote : undefined}
      catalogueNumber={isbn}
      updatedAt={offer.updatedAt}
      staleAfterHours={offer.provider.staleAfterHours}
      now={now}
      flag={flag}
      action={<OfferAction offer={offer} sample={sample} />}
    />
  );
}

const offerKey = (offer: OfferView) => offer.id ?? `${offer.providerId}-${offer.type}`;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

function OfferList({
  list,
  isbn,
  now,
  flagId,
  sample,
}: {
  list: OfferView[];
  isbn: string;
  now: Date;
  flagId?: string;
  sample: boolean;
}) {
  const bands = groupByDistanceBand(list);
  const online = onlineOffers(list);
  const key = offerKey;

  if (list.length === 0) {
    return (
      <EmptyState icon={PackageSearch} title="Nobody nearby has this one listed">
        <p>Try another edition above, or check back: shops update their stock every few days.</p>
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {bands.map((band) => (
        <section key={band.label} aria-label={band.label}>
          <h3 className="label-caps flex items-center gap-3 text-ink-soft after:h-px after:flex-1 after:bg-rule">
            {band.label}
          </h3>
          <div className="mt-3 grid gap-4 xl:grid-cols-2">
            {band.offers.map((offer) => (
              <OfferCard
                key={key(offer)}
                offer={offer}
                isbn={isbn}
                now={now}
                flag={key(offer) === flagId ? 'Cheapest to own' : undefined}
                sample={sample}
              />
            ))}
          </div>
        </section>
      ))}
      {online.length > 0 && (
        <section aria-label="Online, delivered">
          <h3 className="label-caps flex items-center gap-3 text-ink-soft after:h-px after:flex-1 after:bg-rule">
            Online, delivered to you
          </h3>
          {!sample && (
            <p className="mt-2 text-sm text-ink-soft">
              Each one opens the seller&rsquo;s own site in a new tab. Prices there can differ from
              ours; ask a grown-up before paying for anything.
            </p>
          )}
          <div className="mt-3 grid gap-4 xl:grid-cols-2">
            {online.map((offer) => (
              <OfferCard
                key={key(offer)}
                offer={offer}
                isbn={isbn}
                now={now}
                flag={key(offer) === flagId ? 'Cheapest to own' : undefined}
                sample={sample}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export default async function BookPage({ params, searchParams }: PageProps<'/books/[id]'>) {
  const book = await getBookView((await params).id);
  if (!book) notFound();

  const raw = await searchParams;
  const requested = first(raw.isbn);
  const edition = book.editions.find((e) => e.key === requested) ?? book.editions[0] ?? notFound();
  const now = new Date();
  // Where distances are measured from: the PIN code or rounded point in the address (the
  // location chip puts it there), else the default. Used for this request only.
  const { origin } = await resolveOrigin({ pin: first(raw.pin)?.trim(), near: first(raw.near) });

  // Catalogue books get real offers ranked by our API (N6); the sample books shown when the
  // API is down keep their sample offers.
  const sample = Boolean(book.sampleWorkId);
  const compared =
    !sample && edition.isbn13 ? await compareOffers(edition.isbn13, origin) : undefined;
  const all = !edition.isbn13
    ? []
    : book.sampleWorkId
      ? offersFor(book.sampleWorkId, now, edition.isbn13)
      : compared
        ? compareToViews(compared)
        : [];
  const offersDown = compared === null;
  // Real answers name only fresh offers as nearest and cheapest; the API picked them.
  const close = compared ? all.find((o) => o.id === compared.nearestId) : nearest(all);
  const cheapest = compared
    ? all.find((o) => o.id === compared.cheapestToOwnId)
    : cheapestToOwn(all);
  const flagId = cheapest ? offerKey(cheapest) : undefined;
  const cover = edition.cover ?? book.editions.find((e) => e.cover)?.cover ?? null;
  const [related, similar] = book.origin.sample
    ? [[], []]
    : await Promise.all([relatedBooksFor(book.slug), similarBooksFor(book.slug)]);

  const tabs = [
    { value: 'all', label: 'All', list: all },
    { value: 'borrow', label: 'Borrow', list: all.filter((o) => o.type === 'borrow') },
    {
      value: 'new',
      label: 'Buy new',
      list: all.filter((o) => o.type === 'new' && o.distanceKm !== undefined),
    },
    {
      value: 'used',
      label: 'Buy used',
      list: all.filter((o) => o.type === 'used' && o.distanceKm !== undefined),
    },
    { value: 'rent', label: 'Rent', list: all.filter((o) => o.type === 'rent') },
    { value: 'online', label: 'Online', list: all.filter((o) => o.distanceKm === undefined) },
  ];

  return (
    <div className={cn(CONTAINER, 'py-10')}>
      <div className="grid gap-8 md:grid-cols-[14rem_1fr] lg:gap-12">
        <div className="md:sticky md:top-24 md:self-start">
          <BookCover
            title={book.title}
            authors={book.authors}
            src={cover?.large}
            lang={book.lang}
            size="large"
            className="shadow-lift"
          />
        </div>

        <div className="min-w-0">
          <p className="label-caps text-ink-soft">
            {[bookAgeLabel(book), ...book.subjects].join(' · ')}
          </p>
          <h1
            lang={book.lang}
            className="mt-2 font-display text-2xl tracking-tight text-ink sm:text-3xl"
          >
            {book.title}
          </h1>
          {book.subtitle && (
            <p className="mt-1 font-display text-lg text-ink-soft">{book.subtitle}</p>
          )}
          {book.authors.length > 0 && (
            <p className="mt-3 text-base text-ink">
              by <span lang={book.lang}>{book.authors.join(', ')}</span>
            </p>
          )}

          <div className="mt-6 grid gap-6 border-y border-rule py-5 sm:grid-cols-[auto_1fr] sm:items-start">
            {book.editions.length > 1 ? (
              <EditionPicker
                editions={book.editions.map((e) => ({ key: e.key, label: e.label, year: e.year }))}
                current={edition.key}
              />
            ) : (
              <p className="text-sm text-ink-soft">One edition: {edition.label}</p>
            )}
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm sm:justify-self-end">
              {edition.publisher && (
                <>
                  <dt className="text-ink-soft">Publisher</dt>
                  <dd>{edition.publisher}</dd>
                </>
              )}
              {edition.year && (
                <>
                  <dt className="text-ink-soft">Published</dt>
                  <dd className="tabular">{edition.year}</dd>
                </>
              )}
              {edition.pages && (
                <>
                  <dt className="text-ink-soft">Pages</dt>
                  <dd className="tabular">{edition.pages}</dd>
                </>
              )}
              <dt className="text-ink-soft">Language</dt>
              <dd>{edition.language}</dd>
              {edition.format && (
                <>
                  <dt className="text-ink-soft">Format</dt>
                  <dd>{edition.format}</dd>
                </>
              )}
              <dt className="text-ink-soft">ISBN-13</dt>
              <dd className="font-mono">{edition.isbn13 ?? 'None printed'}</dd>
            </dl>
          </div>
          <BookOrigin origin={book.origin} now={now} />

          <section aria-labelledby="where" className="mt-10">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 id="where" className="font-display text-xl tracking-tight">
                Where to get it
              </h2>
              {sample && all.length > 0 && <SampleNote />}
            </div>
            {!sample && edition.isbn13 && <DistancesFrom origin={origin} />}

            {(close || cheapest) && (
              <p className="mt-3 max-w-2xl text-base text-ink">
                {close && close.distanceKm !== undefined && (
                  <>
                    <strong className="font-semibold">Nearest:</strong> {close.provider.name},{' '}
                    <span className="tabular">{formatDistance(close.distanceKm)}</span>,{' '}
                    {close.type === 'borrow' ? 'free to borrow' : formatInr(close.price)}.{' '}
                  </>
                )}
                {cheapest && (
                  <>
                    <strong className="font-semibold">Cheapest to own:</strong>{' '}
                    <span className="tabular text-sale-ink">
                      {formatInr(cheapest.totalPayable ?? cheapest.price)}
                    </span>{' '}
                    {cheapest.type} at {cheapest.provider.name}
                    {cheapest.distanceKm !== undefined ? (
                      <>
                        , <span className="tabular">{formatDistance(cheapest.distanceKm)}</span>.
                      </>
                    ) : (
                      ', delivered.'
                    )}
                  </>
                )}
              </p>
            )}

            <div className="mt-6">
              {all.length > 0 ? (
                <OfferTabs
                  tabs={tabs.map((tab) => ({
                    value: tab.value,
                    label: tab.label,
                    count: tab.list.length,
                    content: (
                      <OfferList
                        list={tab.list}
                        isbn={edition.isbn13 ?? ''}
                        now={now}
                        flagId={flagId}
                        sample={sample}
                      />
                    ),
                  }))}
                />
              ) : offersDown ? (
                <EmptyState icon={PackageSearch} title="We could not load the shops just now">
                  <p>
                    The list of libraries, shops and sellers did not answer in time. Reload the page
                    in a minute.
                  </p>
                </EmptyState>
              ) : (
                <EmptyState icon={PackageSearch} title="No shop or library has listed it yet">
                  <p>
                    Libraries, bookshops and stalls join BookNearBuy one by one. When one near you
                    lists this book, it shows up here with its price and distance.
                  </p>
                </EmptyState>
              )}
            </div>
          </section>
        </div>
      </div>

      <MoreBooks
        title="Readers who liked this also read"
        why="Books often opened in the same visit here, then books many readers of the public goodbooks-10k lists also read. Only totals are counted, for readers of a similar age; we do not track who opened what."
        books={related}
      />
      <MoreBooks
        title="More like this"
        why="Books about similar things, matched from their titles and subjects, in any language, for readers of a similar age."
        books={similar}
      />
      {book.id && <BookViewBeacon workId={book.id} />}
      {!sample && <OriginSync />}
    </div>
  );
}

/** A shelf of other books under the offers; nothing at all when the list is empty. */
function MoreBooks({ title, why, books }: { title: string; why: string; books: BookSummary[] }) {
  if (books.length === 0) return null;
  return (
    <div className="mt-16">
      <BookShelf title={title} why={why}>
        {books.map((other) => (
          <ShelfBook
            key={other.id}
            href={`/books/${other.slug}`}
            title={other.title}
            authors={other.authors}
            coverSrc={other.cover?.card}
            lang={other.language === 'en' ? undefined : other.language}
            meta={bookAgeLabel(other)}
          />
        ))}
      </BookShelf>
    </div>
  );
}

/** Says what the distances are measured from, so a family knows how to read them. */
function DistancesFrom({ origin }: { origin: Origin }) {
  return (
    <p className="mt-2 text-sm text-ink-soft">
      {origin.from === 'default'
        ? `Distances are from ${origin.label}. Set your PIN code at the top of the page to measure from home.`
        : `Distances are in a straight line from ${origin.label}${origin.pincode ? ` (${origin.pincode})` : ''}.`}
    </p>
  );
}

const daysAgo = (days: number) =>
  days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;

/** Where the book details came from, and how fresh they are. */
function BookOrigin({ origin, now }: { origin: BookView['origin']; now: Date }) {
  if (origin.sample) return null;
  const days = origin.fetchedAt
    ? Math.floor((now.getTime() - origin.fetchedAt.getTime()) / 86_400_000)
    : null;
  return (
    <p className="mt-3 text-xs text-ink-soft">
      Book details from{' '}
      {origin.url ? (
        <a href={origin.url} className="underline underline-offset-4 hover:text-ink">
          {origin.name}
        </a>
      ) : (
        origin.name
      )}
      {days !== null && `, checked ${daysAgo(days)}`}. Reading ages are our estimate, so check the
      book itself before you buy.
    </p>
  );
}
