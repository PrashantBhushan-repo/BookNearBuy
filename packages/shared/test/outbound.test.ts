import { describe, expect, it } from 'vitest';
import {
  defaultAction,
  directionsUrl,
  isSameSite,
  offerGonePath,
  offerInputSchema,
  outboundDestination,
  outboundPath,
  type OutboundTarget,
} from '../src/index.js';

const shop: OutboundTarget = {
  offerUrl: null,
  provider: { slug: 'crossword-nagpur', website: null, lat: 21.146, lng: 79.083 },
};
const seller: OutboundTarget = {
  offerUrl: 'https://paperkite.in/books/matilda-9780141365466',
  provider: { slug: 'paper-kite', website: 'https://www.paperkite.in', lat: null, lng: null },
};

describe('isSameSite', () => {
  it('accepts the same host, with or without www, and subdomains', () => {
    expect(isSameSite('https://paperkite.in/a', 'https://www.paperkite.in')).toBe(true);
    expect(isSameSite('https://www.paperkite.in/a', 'http://paperkite.in/')).toBe(true);
    expect(isSameSite('https://shop.paperkite.in/a', 'https://paperkite.in')).toBe(true);
  });

  it('refuses other sites, look-alikes and other schemes', () => {
    expect(isSameSite('https://example.com/a', 'https://paperkite.in')).toBe(false);
    expect(isSameSite('https://evilpaperkite.in/a', 'https://paperkite.in')).toBe(false);
    expect(isSameSite('https://paperkite.in.evil.com/a', 'https://paperkite.in')).toBe(false);
    expect(isSameSite('javascript:alert(1)', 'https://paperkite.in')).toBe(false);
    expect(isSameSite('not a url', 'https://paperkite.in')).toBe(false);
  });
});

describe('outboundDestination', () => {
  it('gives a place with a point directions with only the destination', () => {
    expect(defaultAction(shop)).toBe('directions');
    expect(outboundDestination(shop)).toEqual({
      href: directionsUrl({ lat: 21.146, lng: 79.083 }),
      kind: 'directions',
    });
    expect(directionsUrl({ lat: 21.146, lng: 79.083 })).toBe(
      'https://www.openstreetmap.org/directions?route=%3B21.146%2C79.083',
    );
  });

  it("sends online buyers to the book's page on the seller's own site", () => {
    expect(defaultAction(seller)).toBe('website');
    expect(outboundDestination(seller)).toEqual({ href: seller.offerUrl, kind: 'offer-page' });
  });

  it("falls back to the website when the offer's link is on another site", () => {
    const other = { ...seller, offerUrl: 'https://unrelated.example.com/matilda' };
    expect(outboundDestination(other)).toEqual({
      href: 'https://www.paperkite.in',
      kind: 'website',
    });
  });

  it('falls back to our own place page when there is no website', () => {
    const noSite = { offerUrl: 'https://x.in/a', provider: { ...shop.provider, lat: null } };
    expect(outboundDestination({ ...noSite, provider: { ...noSite.provider, lng: null } })).toEqual(
      { href: '/places/crossword-nagpur', kind: 'place-page' },
    );
    expect(outboundDestination(shop, 'website').kind).toBe('place-page');
  });

  it('ignores a stored website that is not http(s)', () => {
    const bad = { offerUrl: null, provider: { ...seller.provider, website: 'ftp://paperkite.in' } };
    expect(outboundDestination(bad).kind).toBe('place-page');
  });
});

describe('paths and the offer link field', () => {
  it('builds our own addresses', () => {
    expect(outboundPath('abc')).toBe('/r/abc');
    expect(outboundPath('abc', 'website')).toBe('/r/abc?to=website');
    expect(offerGonePath('the-gruffalo')).toBe('/offer-gone?book=the-gruffalo');
    expect(offerGonePath()).toBe('/offer-gone');
  });

  const base = { isbn: '9780141365466', type: 'new', pricePaise: 29900 } as const;

  it('takes an http(s) link, and treats an empty one as none', () => {
    expect(offerInputSchema.parse({ ...base, url: 'https://paperkite.in/m' }).url).toBe(
      'https://paperkite.in/m',
    );
    expect(offerInputSchema.parse({ ...base, url: '  ' }).url).toBeNull();
    expect(offerInputSchema.parse(base).url).toBeNull();
  });

  it('refuses other schemes', () => {
    expect(offerInputSchema.safeParse({ ...base, url: 'javascript:alert(1)' }).success).toBe(false);
    expect(offerInputSchema.safeParse({ ...base, url: 'ftp://paperkite.in/m' }).success).toBe(
      false,
    );
  });
});
