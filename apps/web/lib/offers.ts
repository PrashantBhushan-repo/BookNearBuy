/**
 * Real offers for the book page (N6): every way to get one edition, ranked by our API for the
 * family's point. The point is rounded to about 100 m and sent for this one request only.
 */
import 'server-only';
import {
  compareResponseSchema,
  type ComparedOffer,
  type CompareResponse,
} from '@booknearbuy/shared';
import type { OfferView } from './catalogue';
import type { Origin } from './places';

const API_URL = process.env.API_URL ?? 'http://127.0.0.1:3001';

/** null when the API cannot answer: the page then says so instead of showing nothing. */
export async function compareOffers(
  isbn13: string,
  origin: Origin,
): Promise<CompareResponse | null> {
  const query = new URLSearchParams({ lat: String(origin.lat), lng: String(origin.lng) });
  try {
    const response = await fetch(`${API_URL}/api/v1/editions/${isbn13}/offers?${query}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) throw new Error(`API answered ${response.status}`);
    return compareResponseSchema.parse(await response.json());
  } catch (error) {
    // The URL holds the family's rounded point: log the reason only.
    console.warn(`Offers API unavailable: ${(error as Error).message}`);
    return null;
  }
}

const CONDITION: Record<NonNullable<ComparedOffer['condition']>, string> = {
  'like-new': 'Like new',
  good: 'Good',
  fair: 'Fair',
};

/** "Loan for 14 days" (as library feeds write it) becomes "for 14 days" beside "Free". */
const loanPeriod = (note: string | null) => {
  const days = note?.match(/^loan for (\d{1,3}) days?$/i)?.[1];
  return days ? `for ${days} days` : undefined;
};

/** One ranked offer in the shape the offer cards draw; `rank` keeps the API's order. */
export function toOfferView(offer: ComparedOffer, rank: number): OfferView {
  const { provider } = offer;
  const online = offer.distanceKm === null && provider.lat === null;
  return {
    id: offer.id,
    rank,
    workId: '',
    isbn13: '',
    providerId: provider.slug,
    type: offer.type,
    price: offer.pricePaise / 100,
    priceNote:
      offer.type === 'rent' && offer.rentalDays
        ? `for ${offer.rentalDays} days`
        : offer.type === 'borrow'
          ? loanPeriod(offer.note)
          : undefined,
    deposit: offer.depositPaise !== null ? offer.depositPaise / 100 : undefined,
    condition: offer.condition ? CONDITION[offer.condition] : undefined,
    copies: offer.copies ?? undefined,
    distanceKm: offer.distanceKm ?? undefined,
    // A seller's own words, e.g. "Delivers in 4 to 6 days"; a library's note is its loan period.
    deliveryNote: online && offer.type !== 'borrow' ? (offer.note ?? undefined) : undefined,
    totalPayable: offer.pricePaise / 100,
    updatedHoursAgo: 0,
    updatedAt: new Date(offer.lastVerifiedAt),
    stale: offer.stale,
    provider: {
      id: provider.slug,
      name: provider.name,
      category: provider.kind,
      area: [provider.area, provider.city].filter(Boolean).join(', ') || undefined,
      staleAfterHours: offer.staleAfterHours,
    },
  };
}

/** Physical places first in rank order, then online sellers. */
export function compareToViews(answer: CompareResponse): OfferView[] {
  return [...answer.physical, ...answer.online].map((offer, i) => toOfferView(offer, i));
}
