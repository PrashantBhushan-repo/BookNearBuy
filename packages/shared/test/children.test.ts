import { describe, expect, it } from 'vitest';
import { childInputSchema, readingAgeOf } from '../src/children.js';

const now = new Date('2026-12-07T00:00:00Z');

describe('readingAgeOf', () => {
  it('gives this year’s age, one year either way, from a year of birth', () => {
    expect(readingAgeOf({ birthYear: 2018, schoolClass: null }, now)).toEqual({ from: 7, to: 8 });
  });

  it('gives class + 5 to class + 6 from a school class', () => {
    expect(readingAgeOf({ birthYear: null, schoolClass: 4 }, now)).toEqual({ from: 9, to: 10 });
  });

  it('stays within 6 to 14', () => {
    expect(readingAgeOf({ birthYear: 2020, schoolClass: null }, now)).toEqual({ from: 6, to: 6 });
    expect(readingAgeOf({ birthYear: null, schoolClass: 9 }, now)).toEqual({ from: 14, to: 14 });
  });
});

describe('childInputSchema', () => {
  const base = { nickname: 'Asha', languages: ['en'] };

  it('needs a year of birth or a class, and at least one language', () => {
    expect(childInputSchema.safeParse(base).success).toBe(false);
    expect(childInputSchema.safeParse({ ...base, schoolClass: 3 }).success).toBe(true);
    expect(
      childInputSchema.safeParse({ nickname: 'Asha', schoolClass: 3, languages: [] }).success,
    ).toBe(false);
  });

  it('refuses a year of birth outside ages 6 to 14 and interests not on the list', () => {
    const year = new Date().getFullYear();
    expect(childInputSchema.safeParse({ ...base, birthYear: year - 3 }).success).toBe(false);
    expect(childInputSchema.safeParse({ ...base, birthYear: year - 8 }).success).toBe(true);
    expect(
      childInputSchema.safeParse({ ...base, schoolClass: 3, interests: ['gambling'] }).success,
    ).toBe(false);
  });
});
