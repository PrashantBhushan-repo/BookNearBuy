import { describe, expect, it } from 'vitest';
import { bookListQuerySchema, languageName, toIsbn13, toLanguageTag } from '../src/catalog.js';

describe('toIsbn13', () => {
  it('accepts an ISBN-13 with hyphens', () => {
    expect(toIsbn13('978-0-14-333362-3')).toBe('9780143333623');
  });

  it('converts an ISBN-10, including one ending in X', () => {
    expect(toIsbn13('0141385294')).toBe('9780141385297');
    expect(toIsbn13('080442957X')).toBe('9780804429573');
  });

  it('rejects a wrong check digit and things that are not ISBNs', () => {
    expect(toIsbn13('9780143333624')).toBeNull();
    expect(toIsbn13('0141385295')).toBeNull();
    expect(toIsbn13('fiction')).toBeNull();
    expect(toIsbn13('')).toBeNull();
  });
});

describe('languages', () => {
  it('maps MARC codes and names to BCP 47 tags', () => {
    expect(toLanguageTag('hin')).toBe('hi');
    expect(toLanguageTag('Marathi')).toBe('mr');
    expect(toLanguageTag('Gujrati')).toBe('gu');
    expect(toLanguageTag('en')).toBe('en');
    expect(toLanguageTag('klingon')).toBeNull();
  });

  it('names a tag for display', () => {
    expect(languageName('hi')).toBe('Hindi');
    expect(languageName('or')).toBe('Odia');
  });
});

describe('bookListQuerySchema', () => {
  it('reads query strings and applies a default limit', () => {
    expect(bookListQuerySchema.parse({ age: '8', hasCover: 'true' })).toEqual({
      age: 8,
      hasCover: true,
      limit: 20,
    });
  });

  it('refuses ages outside 6 to 14', () => {
    expect(bookListQuerySchema.safeParse({ age: '15' }).success).toBe(false);
  });
});
