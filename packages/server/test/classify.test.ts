import { describe, expect, it } from 'vitest';
import {
  authorKey,
  cleanSubjects,
  inferKind,
  inferReadingAge,
  makeSlug,
  notForChildren,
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

describe('notForChildren', () => {
  // Real Open Library subjects (2026-12-07) of adult books that had slipped in as 12 to 14.
  it('excludes books tagged for an adult audience', () => {
    const hauntingAdeline = [
      'Dark Romance',
      'Romance',
      'Dark',
      'Spicy',
      'Smut',
      'Stalker',
      'Thriller',
    ];
    const itStartsWithUs = ['Contemporary', 'Romance', 'Friendship', 'Fiction', 'Adult'];
    expect(
      notForChildren({
        title: 'Haunting Adeline',
        authors: ['H. D. Carlton'],
        subjects: hauntingAdeline,
      }),
    ).not.toBeNull();
    expect(
      notForChildren({
        title: 'It Starts with Us',
        authors: ['Colleen Hoover'],
        subjects: itStartsWithUs,
      }),
    ).not.toBeNull();
    expect(notForChildren({ title: 'X', authors: [], subjects: ['New Adult', 'Fiction'] })).toBe(
      'mature topic or adult audience',
    );
  });

  it('catches adult titles that Open Library shelves for children', () => {
    expect(
      notForChildren({
        title: 'A Court of Wings and Ruin',
        authors: ['Sarah J. Maas'],
        subjects: ["Children's fiction", 'Fantasy fiction'],
      }),
    ).toBe('on the adult titles list');
  });

  it('keeps young adult books, and books about adults, for children', () => {
    for (const subjects of [
      ['Young adult fiction', 'Romance'],
      ['Juvenile fiction', 'Adulthood'],
      ['Teen fiction', 'Friendship'],
    ]) {
      expect(notForChildren({ title: 'Fine', authors: ['Someone'], subjects })).toBeNull();
    }
  });
});

describe('teen signs need a youth tag', () => {
  it('no longer treats a romance with no children’s or young adult tag as a children’s book', () => {
    expect(inferReadingAge({ subjects: ['Romance', 'Love stories', 'Fiction'] })).toBeNull();
    expect(inferReadingAge({ subjects: ['Romance', 'Young adult fiction'] })).toEqual({
      from: 12,
      to: 14,
      source: 'rule',
    });
  });

  it('does not read "fifteen" as "teen"', () => {
    expect(inferReadingAge({ subjects: ['Fifteen', 'Love stories'] })).toBeNull();
  });
});

describe('weak adult tags', () => {
  it('keeps a children’s classic that also carries a stray "ADULT" tag', () => {
    const tomSawyer = ['Juvenile fiction', 'Mississippi River', 'ADULT', 'Adventure stories'];
    expect(
      notForChildren({
        title: 'The Adventures of Tom Sawyer',
        authors: ['Mark Twain'],
        subjects: tomSawyer,
      }),
    ).toBeNull();
    const owlService = ["Children's fiction", 'Adult fiction', 'Magic'];
    expect(
      notForChildren({ title: 'The Owl Service', authors: ['Alan Garner'], subjects: owlService }),
    ).toBeNull();
  });

  it('still excludes a book whose only audience tag is "Adult"', () => {
    expect(
      notForChildren({ title: 'A Novel', authors: ['Someone'], subjects: ['Romance', 'Adult'] }),
    ).not.toBeNull();
  });

  it('excludes strong adult tags even next to a youth tag', () => {
    expect(
      notForChildren({ title: 'X', authors: [], subjects: ['Young adult fiction', 'Smut'] }),
    ).not.toBeNull();
  });
});
