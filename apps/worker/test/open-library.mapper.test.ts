import { describe, expect, it } from 'vitest';
import type { SearchDoc } from '../src/catalog/open-library.client.js';
import { mapIsbnRecord, mapSearchDoc, yearFrom } from '../src/catalog/open-library.mapper.js';
import { planSeed, SEED_QUERIES } from '@booknearbuy/server';

const context = {
  coverUrl: (id: number) => `https://covers.test/b/id/${id}-L.jpg`,
  rawKey: 'raw/x.json',
};

// Shape copied from a real Open Library search answer (2026-12-02), trimmed.
const wimpyKid: SearchDoc = {
  key: '/works/OL17812914W',
  title: 'Diary of a Wimpy Kid',
  author_name: ['Jeff Kinney'],
  subject: [
    'Humorous stories',
    'JUVENILE FICTION / Humorous Stories',
    'Juvenile fiction',
    "Children's Books/Ages 9-12 Fiction",
  ],
  language: ['pol', 'eng'],
  first_publish_year: 2007,
  cover_i: 10332154,
  readinglog_count: 2100,
  editions: {
    docs: [
      {
        key: '/books/OL27383445M',
        title: 'Diary of a Wimpy Kid',
        cover_i: 14862240,
        language: ['eng'],
        publisher: ['Puffin Books Penguin Random House UK'],
        publish_date: ['2017'],
        isbn: ['0141385294', '9780141385297'],
      },
    ],
  },
};

describe('mapSearchDoc', () => {
  it('maps a children’s book with its best edition and cover', () => {
    const result = mapSearchDoc(wimpyKid, context);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.book).toMatchObject({
      source: 'open-library',
      sourceRef: '/works/OL17812914W',
      title: 'Diary of a Wimpy Kid',
      authors: ['Jeff Kinney'],
      age: { from: 9, to: 12, source: 'source' },
      kind: 'fiction',
      language: 'en',
      sourcePopularity: 2100,
    });
    expect(result.book.subjects).toEqual(['Humorous stories', 'Juvenile fiction']);
    expect(result.book.editions[0]).toMatchObject({
      isbn13: '9780141385297',
      publisher: 'Puffin Books Penguin Random House UK',
      publishedYear: 2017,
      coverSourceUrl: 'https://covers.test/b/id/14862240-L.jpg',
    });
  });

  it('skips books that are not for children', () => {
    const result = mapSearchDoc({ ...wimpyKid, subject: ['Databases'] }, context);
    expect(result).toEqual({ ok: false, reason: 'not-for-children' });
  });

  it('calls a book English when an English edition exists, whatever edition came back', () => {
    const hindiEdition = {
      docs: [{ key: '/books/OL4M', language: ['hin'], isbn: ['9780141385297'] }],
    };
    const result = mapSearchDoc(
      { ...wimpyKid, language: ['hin', 'eng'], editions: hindiEdition },
      context,
    );

    expect(result.ok && result.book.language).toBe('en');
    expect(result.ok && result.book.editions[0]?.language).toBe('hi');
  });

  it('skips editions in languages Indian children are unlikely to read', () => {
    const spanish = { docs: [{ key: '/books/OL3M', language: ['spa'], isbn: ['9780141385297'] }] };
    expect(mapSearchDoc({ ...wimpyKid, editions: spanish }, context)).toEqual({
      ok: false,
      reason: 'language',
    });
  });

  it('skips an English book with no ISBN, but keeps a Hindi one', () => {
    const noIsbn = { docs: [{ key: '/books/OL1M', language: ['eng'] }] };
    expect(mapSearchDoc({ ...wimpyKid, editions: noIsbn }, context)).toEqual({
      ok: false,
      reason: 'no-isbn',
    });

    const hindi = { docs: [{ key: '/books/OL2M', language: ['hin'] }] };
    const result = mapSearchDoc({ ...wimpyKid, editions: hindi }, context);
    // Kept despite having no ISBN, because the edition is in Hindi.
    expect(result.ok && result.book.editions[0]?.language).toBe('hi');
  });
});

describe('mapIsbnRecord', () => {
  it('builds a book from an edition, its work and authors', () => {
    const result = mapIsbnRecord(
      {
        isbn13: '9780143333623',
        edition: {
          key: '/books/OL26M',
          publishers: ['Puffin India'],
          publish_date: 'Jun 01, 2015',
          number_of_pages: 192,
          languages: [{ key: '/languages/eng' }],
          covers: [-1, 42],
        },
        work: {
          key: '/works/OL5W',
          title: "Grandma's Bag of Stories",
          subjects: ["Children's stories, Indic (English)"],
        },
        authors: ['Sudha Murty'],
      },
      context,
    );

    expect(result.ok && result.book).toMatchObject({
      title: "Grandma's Bag of Stories",
      age: { from: 8, to: 12, source: 'rule' },
      editions: [
        {
          isbn13: '9780143333623',
          publishedYear: 2015,
          pages: 192,
          coverSourceUrl: 'https://covers.test/b/id/42-L.jpg',
        },
      ],
    });
  });
});

describe('helpers', () => {
  it('reads a year from Open Library date strings', () => {
    expect(yearFrom('21/10/2025')).toBe(2025);
    expect(yearFrom('Jul 15, 2008')).toBe(2008);
    expect(yearFrom('n.d.')).toBeNull();
  });

  it('plans one page per query at minimum and scales with the target', () => {
    expect(planSeed(100)).toHaveLength(SEED_QUERIES.length);
    const full = planSeed(5_000);
    expect(full.length).toBe(SEED_QUERIES.reduce((n, q) => n + q.pages, 0));
    expect(full[0]).toEqual({ query: 'subject:"juvenile fiction"', sort: 'readinglog', page: 1 });
  });
});
