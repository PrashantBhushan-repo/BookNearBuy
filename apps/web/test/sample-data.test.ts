import { describe, expect, it } from 'vitest';
import { offers, providers, works } from '../fixtures/sample-data';
import {
  cheapestToOwn,
  groupByDistanceBand,
  offersFor,
  onlineOffers,
  searchWorks,
} from '../lib/catalogue';

/** ISBN-13 check digit: weights 1,3,1,3...; the total must be a multiple of 10. */
function isValidIsbn13(isbn: string): boolean {
  if (!/^97[89]\d{10}$/.test(isbn)) return false;
  const total = [...isbn].reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0);
  return total % 10 === 0;
}

const now = new Date('2026-12-02T12:00:00Z');

describe('sample data', () => {
  it('uses valid ISBN-13s for every edition', () => {
    const isbns = works.flatMap((work) => work.editions.map((edition) => edition.isbn13));
    expect(isbns.filter((isbn) => !isValidIsbn13(isbn))).toEqual([]);
    expect(new Set(isbns).size).toBe(isbns.length);
  });

  it('only has offers for books, editions and providers that exist', () => {
    for (const offer of offers) {
      const work = works.find((w) => w.id === offer.workId);
      expect(work, offer.workId).toBeDefined();
      expect(work?.editions.map((e) => e.isbn13)).toContain(offer.isbn13);
      expect(providers.map((p) => p.id)).toContain(offer.providerId);
    }
  });

  it('only has books for readers aged 6 to 14', () => {
    for (const work of works) {
      const [from, to] = work.ages;
      expect(from, work.id).toBeGreaterThanOrEqual(6);
      expect(to, work.id).toBeLessThanOrEqual(14);
      expect(from, work.id).toBeLessThanOrEqual(to);
    }
  });

  it('gives online offers a delivery total and physical offers a distance', () => {
    for (const offer of offers) {
      const online = providers
        .find((p) => p.id === offer.providerId)
        ?.category.startsWith('online');
      if (online) expect(offer.totalPayable, offer.providerId).toBeDefined();
      else expect(offer.distanceKm, offer.providerId).toBeDefined();
    }
  });
});

describe('catalogue helpers', () => {
  it('finds books by title, author, transliteration and ISBN', () => {
    expect(searchWorks('ruskin').map((w) => w.id)).toEqual([
      'the-blue-umbrella',
      'the-room-on-the-roof',
    ]);
    expect(searchWorks('idgah').map((w) => w.id)).toEqual(['idgah']);
    expect(searchWorks('premchand').map((w) => w.id)).toEqual(['idgah']);
    expect(searchWorks('978-81-7167-340-7').map((w) => w.id)).toEqual(['the-blue-umbrella']);
    expect(searchWorks('no such book')).toEqual([]);
  });

  it('orders physical offers by distance band, then price', () => {
    const bands = groupByDistanceBand(offersFor('harry-potter-philosophers-stone', now));

    expect(bands.map((band) => band.label)).toEqual(['Within 2 km', '2 to 5 km', '5 to 10 km']);
    expect(bands[1]?.offers.map((o) => o.price)).toEqual([180, 399]);
  });

  it('ranks online offers by price plus delivery', () => {
    const online = onlineOffers(offersFor('harry-potter-philosophers-stone', now));
    expect(online.map((o) => o.totalPayable)).toEqual([270, 399]);
  });

  it('finds the cheapest way to own a copy, delivery included', () => {
    const cheapest = cheapestToOwn(offersFor('harry-potter-philosophers-stone', now));
    expect(cheapest?.providerId).toBe('corner-shelf');
  });
});
