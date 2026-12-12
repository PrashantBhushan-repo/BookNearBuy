/**
 * Reads the sample data for the preview pages. Real catalogue, search and ranking replace this
 * in F3, F4 and N6; the shapes here are deliberately simple.
 */
import { formatDistance, formatInr } from '@booknearbuy/ui';
import {
  offers,
  providers,
  works,
  type SampleOffer,
  type SampleProvider,
  type SampleWork,
} from '../fixtures/sample-data';

export type OfferView = SampleOffer & {
  provider: SampleProvider;
  updatedAt: Date;
  /** Real offers (N6): the offer id, its place in the API's ranking, and whether it may have changed. */
  id?: string;
  rank?: number;
  stale?: boolean;
};

/** Real offers keep the order our API ranked them in; sample offers use the simple rule below. */
const byRank = (a: OfferView, b: OfferView) => (a.rank ?? 0) - (b.rank ?? 0);
const ranked = (list: OfferView[]) => list.every((offer) => offer.rank !== undefined);

export function getWork(id: string): SampleWork | undefined {
  return works.find((work) => work.id === id);
}

function normalise(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Plain substring match over title, author and ISBN. Real search (typos, ranking) is F4. */
export function searchWorks(query: string): SampleWork[] {
  const q = normalise(query);
  if (!q) return works;
  const digits = query.replace(/[\s-]/g, '');
  return works.filter((work) => {
    const haystack = normalise(
      [
        work.title,
        work.titleLatin ?? '',
        work.subtitle ?? '',
        ...work.authors,
        ...(work.authorsLatin ?? []),
      ].join(' '),
    );
    return haystack.includes(q) || work.editions.some((edition) => edition.isbn13 === digits);
  });
}

/** Preview offers for one ISBN, whichever book it belongs to. */
export function offersForIsbn(isbn13: string, now: Date): OfferView[] {
  const offer = offers.find((o) => o.isbn13 === isbn13);
  return offer ? offersFor(offer.workId, now, isbn13) : [];
}

export function offersFor(workId: string, now: Date, isbn13?: string): OfferView[] {
  return offers
    .filter((offer) => offer.workId === workId && (!isbn13 || offer.isbn13 === isbn13))
    .flatMap((offer) => {
      const provider = providers.find((p) => p.id === offer.providerId);
      if (!provider) return [];
      return [
        {
          ...offer,
          provider,
          updatedAt: new Date(now.getTime() - offer.updatedHoursAgo * 3_600_000),
        },
      ];
    });
}

export const DISTANCE_BANDS = [
  { maxKm: 2, label: 'Within 2 km' },
  { maxKm: 5, label: '2 to 5 km' },
  { maxKm: 10, label: '5 to 10 km' },
  { maxKm: Infinity, label: 'More than 10 km' },
] as const;

export interface Band {
  label: string;
  offers: OfferView[];
}

/** Physical offers: nearest band first, then cheapest inside each band (the N6 rule, simplified). */
export function groupByDistanceBand(list: OfferView[]): Band[] {
  const physical = list.filter((offer) => offer.distanceKm !== undefined);
  const order = ranked(list)
    ? byRank
    : (a: OfferView, b: OfferView) =>
        a.price - b.price || (a.distanceKm ?? 0) - (b.distanceKm ?? 0);
  return DISTANCE_BANDS.map((band, index) => {
    const lower = index === 0 ? 0 : (DISTANCE_BANDS[index - 1]?.maxKm ?? 0);
    return {
      label: band.label,
      offers: physical
        .filter((offer) => {
          const km = offer.distanceKm ?? Infinity;
          return km > lower && km <= band.maxKm;
        })
        .sort(order),
    };
  }).filter((band) => band.offers.length > 0);
}

/** Online offers are a separate list, ranked by what the reader actually pays. */
export function onlineOffers(list: OfferView[]): OfferView[] {
  return list
    .filter((offer) => offer.distanceKm === undefined)
    .sort(
      ranked(list) ? byRank : (a, b) => (a.totalPayable ?? a.price) - (b.totalPayable ?? b.price),
    );
}

/** The cheapest way to own the book (buying new or used), anywhere. */
export function cheapestToOwn(list: OfferView[]): OfferView | undefined {
  return list
    .filter((offer) => offer.type === 'new' || offer.type === 'used')
    .sort((a, b) => (a.totalPayable ?? a.price) - (b.totalPayable ?? b.price))[0];
}

export function nearest(list: OfferView[]): OfferView | undefined {
  return list
    .filter((offer) => offer.distanceKm !== undefined)
    .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0))[0];
}

/** BCP 47 language of the book's own title and authors, when not English. */
export function workLang(work: SampleWork): string | undefined {
  return work.editions[0]?.language === 'Hindi' ? 'hi' : undefined;
}

/** "Ages 9 to 14" style label; ages are our own estimates. */
export function ageLabel(work: SampleWork): string {
  const [from, to] = work.ages;
  return from === to ? `Age ${from}` : `Ages ${from} to ${to}`;
}

/** One short line for a shelf or a search row, for example "Borrow free · 1.4 km". */
export function availabilityLine(workId: string, now: Date): string | undefined {
  const list = offersFor(workId, now);
  const close = nearest(list);
  if (!close || close.distanceKm === undefined) return undefined;
  const distance = formatDistance(close.distanceKm);
  if (close.type === 'borrow') return `Borrow free · ${distance}`;
  if (close.type === 'rent') return `Rent ${formatInr(close.price)} · ${distance}`;
  return `${close.type === 'used' ? 'Used' : 'New'} ${formatInr(close.price)} · ${distance}`;
}
