import { describe, expect, it } from 'vitest';
import {
  COMPARE_MAX_PHYSICAL,
  compareQuerySchema,
  distanceKm,
  rankOffers,
  type LiveOffer,
} from '../src/compare.js';

const now = new Date('2026-12-12T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
// Sitabuldi, Nagpur. 0.009 degrees of latitude is about 1 km.
const origin = { lat: 21.146, lng: 79.083 };
const kmNorth = (km: number) => ({ lat: origin.lat + km * 0.009, lng: origin.lng });

let n = 0;
function offer(over: {
  name: string;
  kind?: LiveOffer['provider']['kind'];
  at?: { lat: number; lng: number } | null;
  type?: LiveOffer['type'];
  price?: number;
  source?: LiveOffer['source'];
  verifiedHoursAgo?: number;
}): LiveOffer {
  n += 1;
  const at = over.at === undefined ? kmNorth(1) : over.at;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    type: over.type ?? 'new',
    pricePaise: over.price ?? 20_000,
    depositPaise: null,
    rentalDays: null,
    condition: over.type === 'used' ? 'good' : null,
    copies: null,
    note: null,
    url: null,
    source: over.source ?? 'portal',
    sourceUpdatedAt: hoursAgo(over.verifiedHoursAgo ?? 1),
    lastVerifiedAt: hoursAgo(over.verifiedHoursAgo ?? 1),
    provider: {
      slug: over.name.toLowerCase().replace(/\s+/g, '-'),
      name: over.name,
      kind: over.kind ?? 'bookstore',
      area: null,
      city: 'Nagpur',
      website: null,
      lat: at?.lat ?? null,
      lng: at?.lng ?? null,
    },
  };
}

const names = (list: { provider: { name: string } }[]) => list.map((o) => o.provider.name);

describe('distanceKm', () => {
  it('matches a known distance: Nagpur to Mumbai is about 690 km', () => {
    expect(distanceKm(origin, { lat: 19.076, lng: 72.8777 })).toBeGreaterThan(680);
    expect(distanceKm(origin, { lat: 19.076, lng: 72.8777 })).toBeLessThan(700);
    expect(distanceKm(origin, kmNorth(3))).toBeCloseTo(3, 0);
  });
});

describe('rankOffers', () => {
  it('ranks by distance band first, then price inside a band', () => {
    const ranked = rankOffers(
      '9780141365466',
      [
        offer({ name: 'Far and cheap', at: kmNorth(7), price: 9_000 }),
        offer({ name: 'Near and dear', at: kmNorth(0.8), price: 22_000 }),
        offer({ name: 'Near and cheaper', at: kmNorth(1.6), price: 15_000 }),
        offer({ name: 'Middle', at: kmNorth(3), price: 10_000 }),
      ],
      origin,
      now,
    );
    expect(names(ranked.physical)).toEqual([
      'Near and cheaper',
      'Near and dear',
      'Middle',
      'Far and cheap',
    ]);
    expect(ranked.physical.map((o) => o.band)).toEqual([0, 0, 1, 2]);
    expect(ranked.physical[0]?.distanceKm).toBeCloseTo(1.6, 1);
  });

  it('puts offers that may have changed after fresh ones, and never names them nearest or cheapest', () => {
    const ranked = rankOffers(
      'x',
      [
        offer({
          name: 'Old webhook',
          at: kmNorth(0.5),
          price: 5_000,
          source: 'webhook',
          verifiedHoursAgo: 60,
        }),
        offer({ name: 'Fresh portal', at: kmNorth(4), price: 30_000, verifiedHoursAgo: 60 }),
      ],
      origin,
      now,
    );
    // 60 hours is stale for a webhook (48) but fine for the portal (7 days).
    expect(names(ranked.physical)).toEqual(['Fresh portal', 'Old webhook']);
    expect(ranked.physical.map((o) => o.stale)).toEqual([false, true]);
    expect(ranked.nearestId).toBe(ranked.physical[0]?.id);
    expect(ranked.cheapestToOwnId).toBe(ranked.physical[0]?.id);
  });

  it('keeps online sellers apart, cheapest first, and leaves out places beyond 50 km', () => {
    const ranked = rankOffers(
      'x',
      [
        offer({ name: 'Kite', kind: 'online-new', at: null, price: 31_000 }),
        offer({ name: 'Swap', kind: 'rental', at: null, type: 'rent', price: 4_900 }),
        offer({ name: 'Other city', at: kmNorth(80) }),
        offer({ name: 'Local', at: kmNorth(2) }),
      ],
      origin,
      now,
    );
    expect(names(ranked.online)).toEqual(['Swap', 'Kite']);
    expect(ranked.online.every((o) => o.distanceKm === null && o.band === null)).toBe(true);
    expect(names(ranked.physical)).toEqual(['Local']);
    // A rental is not a way to own the book.
    expect(ranked.cheapestToOwnId).toBe(ranked.physical[0]?.id);
  });

  it('without a point, ranks by price and gives no distances; a place with no location goes last', () => {
    const noPoint = rankOffers(
      'x',
      [offer({ name: 'Dear', price: 30_000 }), offer({ name: 'Cheap', price: 10_000 })],
      null,
      now,
    );
    expect(names(noPoint.physical)).toEqual(['Cheap', 'Dear']);
    expect(noPoint.nearestId).toBeNull();

    const unlocated = rankOffers(
      'x',
      [offer({ name: 'Somewhere', at: null, price: 1 }), offer({ name: 'Far', at: kmNorth(30) })],
      origin,
      now,
    );
    expect(names(unlocated.physical)).toEqual(['Far', 'Somewhere']);
  });

  it(`shows at most ${COMPARE_MAX_PHYSICAL} places`, () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      offer({ name: `Shop ${i}`, price: 1_000 + i }),
    );
    expect(rankOffers('x', many, origin, now).physical).toHaveLength(COMPARE_MAX_PHYSICAL);
  });
});

describe('compareQuerySchema', () => {
  it('rounds the point to about 100 m and needs both halves', () => {
    expect(compareQuerySchema.parse({ lat: '21.14567', lng: '79.08321' })).toEqual({
      lat: 21.146,
      lng: 79.083,
    });
    expect(compareQuerySchema.parse({})).toEqual({});
    expect(compareQuerySchema.safeParse({ lat: '21.1' }).success).toBe(false);
    expect(compareQuerySchema.safeParse({ lat: '51.5', lng: '-0.12' }).success).toBe(false);
  });
});
