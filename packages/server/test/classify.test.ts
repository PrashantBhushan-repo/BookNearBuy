import { describe, expect, it } from 'vitest';
import {
  authorKey,
  cleanSubjects,
  inferKind,
  inferReadingAge,
  makeSlug,
} from '../src/catalog/classify.js';

describe('inferReadingAge', () => {
  it('uses the school class first', () => {
    expect(inferReadingAge({ subjects: [], schoolClass: 6 })).toEqual({
      from: 11,
      to: 12,
      source: 'class',
    });
    expect(inferReadingAge({ subjects: [], schoolClass: 9 })).toEqual({
      from: 14,
      to: 14,
      source: 'class',
    });
  });

  it('reads ages and grades the source wrote in its subjects', () => {
    expect(inferReadingAge({ subjects: ["Children's Books/Ages 9-12 Fiction"] })).toEqual({
      from: 9,
      to: 12,
      source: 'source',
    });
    expect(inferReadingAge({ subjects: ['Reading Level-Grade 3'] })).toMatchObject({
      from: 8,
      to: 9,
    });
    expect(inferReadingAge({ subjects: ['Ages 4-8', 'Juvenile fiction'] })).toEqual({
      from: 6,
      to: 8,
      source: 'source',
    });
  });

  it('gives a range that runs past 14 the teen band, not a single year', () => {
    // Real Harry Potter subjects: US reading-level tags from some editions.
    const subjects = ['Juvenile fiction', 'Reading Level-Grade 9', 'Reading Level-Grade 12'];
    expect(inferReadingAge({ subjects })).toEqual({ from: 12, to: 14, source: 'source' });
  });

  it('skips books whose stated age is outside 6 to 14', () => {
    expect(inferReadingAge({ subjects: ['Ages 2-4'] })).toBeNull();
    expect(inferReadingAge({ subjects: ['Ages 16 and up'] })).toBeNull();
  });

  it('falls back to rules from the subjects', () => {
    expect(inferReadingAge({ subjects: ['Picture books for children'] })).toMatchObject({
      from: 6,
      to: 7,
      source: 'rule',
    });
    expect(inferReadingAge({ subjects: ['Young adult fiction'] })).toMatchObject({
      from: 12,
      to: 14,
    });
    expect(inferReadingAge({ subjects: ['Juvenile fiction', 'Friendship'] })).toMatchObject({
      from: 8,
      to: 12,
    });
  });

  // Real subject lists from Open Library (2026-12-02), trimmed.
  it('never gives a children’s age to a book about self-harm or sexual abuse', () => {
    const girlInPieces = [
      "Children's fiction",
      'Self-mutilation, fiction',
      'Child sexual abuse, fiction',
      'Juvenile fiction',
      'Suicidal behavior',
    ];
    expect(inferReadingAge({ subjects: girlInPieces })).toBeNull();
    expect(inferReadingAge({ subjects: ['Ages 9-12', 'Sexual abuse'] })).toBeNull();
  });

  it('gives teen novels 12 to 14, even when tagged "Juvenile fiction"', () => {
    const shatterMe = ['Love', 'Science fiction', 'Juvenile fiction', 'Love stories'];
    const summerPretty = ['Coming of age', 'Teenage girls', 'Juvenile fiction'];
    const cruelPrince = ['Fantasy', 'Juvenile fiction', 'Young adult fiction, royalty'];
    for (const subjects of [shatterMe, summerPretty, cruelPrince]) {
      expect(inferReadingAge({ subjects })).toEqual({ from: 12, to: 14, source: 'rule' });
    }
  });

  it('treats a teen novel with gay characters as a teen novel, not a mature one', () => {
    expect(
      inferReadingAge({ subjects: ['Juvenile fiction', 'Sexual minorities', 'Gay teenagers'] }),
    ).toEqual({ from: 12, to: 14, source: 'rule' });
  });

  it('does not mistake ordinary words for mature topics', () => {
    expect(
      inferReadingAge({ subjects: ['Juvenile fiction', 'Grapes', 'Drapes', 'Fifteen puzzles'] }),
    ).toMatchObject({ from: 8, to: 12 });
  });

  it('skips books with no sign they are for children', () => {
    expect(inferReadingAge({ subjects: ['Databases', 'Computer science'] })).toBeNull();
  });
});

describe('inferKind', () => {
  it('picks one kind', () => {
    expect(inferKind({ subjects: [], schoolClass: 3 })).toBe('textbook');
    expect(inferKind({ subjects: ['JUVENILE FICTION / Comics & Graphic Novels'] })).toBe('comics');
    expect(inferKind({ subjects: ['Picture books'] })).toBe('picture-book');
    expect(inferKind({ subjects: ['Stories in rhyme'] })).toBe('poetry');
    expect(inferKind({ subjects: ['Juvenile fiction'] })).toBe('fiction');
    expect(inferKind({ subjects: ['Animals', 'Juvenile literature'] })).toBe('non-fiction');
  });
});

describe('helpers', () => {
  it('treats spacing and accents in author names as the same author', () => {
    expect(authorKey('J.K. Rowling')).toBe(authorKey('J. K. Rowling'));
    expect(authorKey('Éric Carle')).toBe(authorKey('Eric Carle'));
    // Hindi vowel signs are letters, not accents: they must stay.
    expect(authorKey('प्रेमचंद')).toBe('प्रेमचंद');
  });

  it('makes readable, stable slugs, also for Hindi titles', () => {
    expect(makeSlug("Harry Potter and the Philosopher's Stone", '/works/OL82563W')).toBe(
      'harry-potter-and-the-philosopher-s-stone-ol82563w',
    );
    expect(makeSlug('ईदगाह', '/works/OL123W')).toBe('book-ol123w');
  });

  it('keeps short readable subjects and drops shelving codes', () => {
    expect(
      cleanSubjects([
        'Juvenile fiction',
        'JUVENILE FICTION / Humorous Stories',
        'juvenile fiction',
        'Diaries -- Juvenile fiction',
        'nyt:childrens-middle-grade=2008-01-01',
        'Friendship',
      ]),
    ).toEqual(['Juvenile fiction', 'Friendship']);
  });
});
