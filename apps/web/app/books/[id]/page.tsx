import {
  BookCover,
  EmptyState,
  ProviderCard,
  cn,
  formatDistance,
  formatInr,
} from '@booknearbuy/ui';
import { ArrowUpRight, Navigation, PackageSearch } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PreviewAction } from '../../../components/preview-action';
import { SampleNote } from '../../../components/sample-note';
import {
  ageLabel,
  cheapestToOwn,
  getWork,
  groupByDistanceBand,
  nearest,
  offersFor,
  onlineOffers,
  workLang,
  type OfferView,
} from '../../../lib/catalogue';
import { CONTAINER } from '../../../lib/layout';
import { EditionPicker } from './edition-picker';
import { OfferTabs } from './offer-tabs';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: PageProps<'/books/[id]'>): Promise<Metadata> {
  const work = getWork((await params).id);
  return { title: work ? `${work.title} near you` : 'Book not found' };
}

function OfferCard({
  offer,
  isbn,
  now,
  flag,
}: {
  offer: OfferView;
  isbn: string;
  now: Date;
  flag?: string;
}) {
  const physical = offer.distanceKm !== undefined;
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
      action={
        <PreviewAction
          size="sm"
          variant={physical ? 'secondary' : 'primary'}
          message={
            physical
              ? `This will open directions to ${offer.provider.name}.`
              : `This will take you to ${offer.provider.name} to buy it.`
          }
        >
          {physical ? <Navigation aria-hidden /> : <ArrowUpRight aria-hidden />}
          {physical ? 'Directions' : 'Go to seller'}
        </PreviewAction>
      }
    />
  );
}

function OfferList({
  list,
  isbn,
  now,
  flagId,
}: {
  list: OfferView[];
  isbn: string;
  now: Date;
  flagId?: string;
}) {
  const bands = groupByDistanceBand(list);
  const online = onlineOffers(list);
  const key = (offer: OfferView) => `${offer.providerId}-${offer.type}`;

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
          <div className="mt-3 grid gap-4 xl:grid-cols-2">
            {online.map((offer) => (
              <OfferCard
                key={key(offer)}
                offer={offer}
                isbn={isbn}
                now={now}
                flag={key(offer) === flagId ? 'Cheapest to own' : undefined}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export default async function BookPage({ params, searchParams }: PageProps<'/books/[id]'>) {
  const work = getWork((await params).id);
  if (!work) notFound();

  const requested = (await searchParams).isbn;
  const edition =
    work.editions.find((e) => e.isbn13 === requested) ?? work.editions[0] ?? notFound();
  const now = new Date();
  const all = offersFor(work.id, now, edition.isbn13);
  const close = nearest(all);
  const cheapest = cheapestToOwn(all);
  const flagId = cheapest ? `${cheapest.providerId}-${cheapest.type}` : undefined;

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
            title={work.title}
            authors={work.authors}
            lang={workLang(work)}
            size="large"
            className="shadow-lift"
          />
        </div>

        <div className="min-w-0">
          <p className="label-caps text-ink-soft">
            {[ageLabel(work), ...work.subjects].join(' · ')}
          </p>
          <h1
            lang={workLang(work)}
            className="mt-2 font-display text-2xl tracking-tight text-ink sm:text-3xl"
          >
            {work.title}
          </h1>
          {work.subtitle && (
            <p className="mt-1 font-display text-lg text-ink-soft">{work.subtitle}</p>
          )}
          <p className="mt-3 text-base text-ink">
            by <span lang={workLang(work)}>{work.authors.join(', ')}</span>
          </p>

          <div className="mt-6 grid gap-6 border-y border-rule py-5 sm:grid-cols-[auto_1fr] sm:items-start">
            {work.editions.length > 1 ? (
              <EditionPicker editions={work.editions} current={edition.isbn13} />
            ) : (
              <p className="text-sm text-ink-soft">One edition: {edition.label}</p>
            )}
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm sm:justify-self-end">
              <dt className="text-ink-soft">Publisher</dt>
              <dd>{edition.publisher}</dd>
              <dt className="text-ink-soft">Published</dt>
              <dd className="tabular">{edition.year}</dd>
              {edition.pages && (
                <>
                  <dt className="text-ink-soft">Pages</dt>
                  <dd className="tabular">{edition.pages}</dd>
                </>
              )}
              <dt className="text-ink-soft">Language</dt>
              <dd>{edition.language}</dd>
              <dt className="text-ink-soft">Format</dt>
              <dd>{edition.format}</dd>
              <dt className="text-ink-soft">ISBN-13</dt>
              <dd className="font-mono">{edition.isbn13}</dd>
            </dl>
          </div>

          <section aria-labelledby="where" className="mt-10">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 id="where" className="font-display text-xl tracking-tight">
                Where to get it
              </h2>
              <SampleNote />
            </div>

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
              <OfferTabs
                tabs={tabs.map((tab) => ({
                  value: tab.value,
                  label: tab.label,
                  count: tab.list.length,
                  content: (
                    <OfferList list={tab.list} isbn={edition.isbn13} now={now} flagId={flagId} />
                  ),
                }))}
              />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
