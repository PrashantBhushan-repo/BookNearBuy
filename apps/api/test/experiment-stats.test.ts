import { describe, expect, it } from 'vitest';
import { summarise } from '../src/experiments/experiments.service.js';
import {
  erfc,
  neededPerVariant,
  splitP,
  twoProportionP,
  twoSidedP,
  wilson,
} from '../src/experiments/stats.js';

describe('experiment statistics', () => {
  it('computes normal tail areas', () => {
    expect(erfc(0)).toBeCloseTo(1, 6);
    expect(twoSidedP(1.959964)).toBeCloseTo(0.05, 4);
    expect(twoSidedP(-2.575829)).toBeCloseTo(0.01, 4);
  });

  it('keeps the Wilson interval inside 0 to 1, even with no clicks', () => {
    expect(wilson(0, 0)).toEqual({ low: 0, high: 0 });
    const none = wilson(0, 10);
    expect(none.low).toBe(0);
    expect(none.high).toBeCloseTo(0.2775, 3);
    const some = wilson(100, 1000);
    expect(some.low).toBeCloseTo(0.0828, 3);
    expect(some.high).toBeCloseTo(0.1204, 3);
  });

  it('compares two click rates with a pooled z-test', () => {
    expect(
      twoProportionP({ successes: 100, trials: 1000 }, { successes: 130, trials: 1000 }),
    ).toBeCloseTo(0.0355, 3);
    expect(twoProportionP({ successes: 5, trials: 50 }, { successes: 5, trials: 50 })).toBeCloseTo(
      1,
      6,
    );
    expect(twoProportionP({ successes: 0, trials: 0 }, { successes: 1, trials: 9 })).toBeNull();
  });

  it('flags a split that is too uneven to come from 50/50 assignment', () => {
    expect(splitP([500, 500])).toBeCloseTo(1, 6);
    expect(splitP([5000, 5300])).toBeCloseTo(0.0031, 3);
    expect(splitP([0, 0])).toBeNull();
  });

  it('says how many impressions are needed to see a 20% change', () => {
    expect(neededPerVariant(0.1)).toBe(3841);
    expect(neededPerVariant(0)).toBeNull();
  });

  it('adds up days per variant, control first', () => {
    const result = summarise('popular-ranker', [
      {
        day: '2026-12-10',
        experiment: 'popular-ranker',
        variant: 'r5',
        impressions: 60,
        clicks: 9,
      },
      {
        day: '2026-12-11',
        experiment: 'popular-ranker',
        variant: 'r5',
        impressions: 40,
        clicks: 4,
      },
      {
        day: '2026-12-11',
        experiment: 'popular-ranker',
        variant: 'r2',
        impressions: 100,
        clicks: 10,
      },
      { day: '2026-12-11', experiment: 'elsewhere', variant: 'r2', impressions: 999, clicks: 999 },
    ]);
    expect(result.variants.map((v) => [v.variant, v.impressions, v.clicks])).toEqual([
      ['r2', 100, 10],
      ['r5', 100, 13],
    ]);
    expect(result.splitPValue).toBeCloseTo(1, 6);
    expect(result.neededPerVariant).toBe(3841);
  });
});
