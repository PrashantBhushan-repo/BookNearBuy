import { describe, expect, it } from 'vitest';
import {
  boostAvailable,
  feedLocationShape,
  hasBothOrNeither,
  nearbyNote,
  shortDistance,
  type NearbyStock,
} from '../src/local.js';
import { homeFeedQuerySchema } from '../src/activity.js';

const near = (...ids: string[]) => new Set(ids);

describe('boostAvailable', () => {
  const shelf = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

  it('lifts a nearby book at most three places', () => {
    expect(boostAvailable(shelf, (id) => near('f').has(id))).toEqual([
      'a',
      'b',
      'f',
      'c',
      'd',
      'e',
      'g',
    ]);
  });

  it('lifts each nearby book at most three places and drops nothing', () => {
    const result = boostAvailable(shelf, (id) => near('d', 'e').has(id));

    // d (4th) lifts 3 places to the top; e (5th) lifts 3 places, landing just below it and a.
    expect(result).toEqual(['d', 'a', 'e', 'b', 'c', 'f', 'g']);
    expect([...result].sort()).toEqual(shelf);
  });

  it('cannot lift past the top of the shelf', () => {
    expect(boostAvailable(shelf, (id) => near('b').has(id))).toEqual([
      'b',
      'a',
      'c',
      'd',
      'e',
      'f',
      'g',
    ]);
  });

  it('changes nothing when no book or every book is nearby', () => {
    expect(boostAvailable(shelf, () => false)).toEqual(shelf);
    expect(boostAvailable(shelf, () => true)).toEqual(shelf);
  });

  it('respects a different limit', () => {
    expect(boostAvailable(shelf, (id) => id === 'g', 1)).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
      'g',
      'f',
    ]);
  });
});

describe('nearbyNote', () => {
  const stock = (over: Partial<NearbyStock>): NearbyStock => ({
    workId: '00000000-0000-4000-8000-000000000000',
    places: 1,
    borrowKm: null,
    cheapest: null,
    ...over,
  });

  it('prefers a free library copy', () => {
    const note = nearbyNote(
      stock({ borrowKm: 1.43, cheapest: { type: 'used', pricePaise: 18000, km: 0.4 } }),
    );
    expect(note).toBe('Borrow free · 1.4 km');
  });

  it('otherwise gives the cheapest copy and where it is', () => {
    expect(nearbyNote(stock({ cheapest: { type: 'used', pricePaise: 18000, km: 3.2 } }))).toBe(
      '₹180 used · 3.2 km',
    );
    expect(nearbyNote(stock({ cheapest: { type: 'rent', pricePaise: 4900, km: 0.65 } }))).toBe(
      'Rent for ₹49 · 700 m',
    );
    expect(nearbyNote(stock({ cheapest: { type: 'new', pricePaise: 129900, km: 12.3 } }))).toBe(
      '₹1,299 new · 12 km',
    );
  });

  it('never says less than 100 m', () => {
    expect(shortDistance(0.01)).toBe('100 m');
    expect(shortDistance(0.9997)).toBe('1.0 km');
    expect(shortDistance(9.96)).toBe('10 km');
  });
});

describe('feed location parameters', () => {
  it('rounds the point to about 100 m', () => {
    const parsed = homeFeedQuerySchema.parse({ lat: '21.14567', lng: '79.08812' });
    expect(parsed).toMatchObject({ lat: 21.146, lng: 79.088 });
  });

  it('needs both coordinates or neither', () => {
    expect(homeFeedQuerySchema.safeParse({ lat: '21.1' }).success).toBe(false);
    expect(homeFeedQuerySchema.safeParse({}).success).toBe(true);
    expect(hasBothOrNeither({ lat: 1, lng: 2 })).toBe(true);
  });

  it('refuses points outside India', () => {
    expect(homeFeedQuerySchema.safeParse({ lat: '51.5', lng: '-0.12' }).success).toBe(false);
    expect(Object.keys(feedLocationShape)).toEqual(['lat', 'lng']);
  });
});
