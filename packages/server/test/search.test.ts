import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { searchBooks, toPrefixQuery } from '../src/catalog/catalog-queries.js';
import { upsertBook, type NormalizedBook } from '../src/catalog/upsert-book.js';
import { createDatabase, type Database } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { startPostgres } from '../src/testing/index.js';

const book = (
  ref: string,
  title: string,
  authors: string[],
  extra: Partial<NormalizedBook> = {},
): NormalizedBook => ({
  source: 'test',
  sourceRef: ref,
  title,
  authors,
  subjects: ['Juvenile fiction'],
  kind: 'fiction',
  age: { from: 8, to: 12, source: 'rule' },
  language: 'en',
  sourcePopularity: 10,
  editions: [{ sourceRef: ref, language: extra.language ?? 'en' }],
  ...extra,
});

const search = (db: Database, q: string, extra = {}) =>
  searchBooks(db.db, { q, page: 1, pageSize: 20, ...extra });

describe('toPrefixQuery', () => {
  it('joins words with AND and lets the last word be half-typed', () => {
    expect(toPrefixQuery('Harry Pot')).toBe('harry & pot:*');
  });

  it('drops anything that could be a tsquery operator', () => {
    expect(toPrefixQuery("matilda' | !dahl & (x)")).toBe('matilda & dahl & x:*');
    expect(toPrefixQuery('  --  ')).toBeNull();
  });

  it('keeps Hindi words whole, vowel signs included', () => {
    expect(toPrefixQuery('ईदगाह प्रेमचंद')).toBe('ईदगाह & प्रेमचंद:*');
  });
});

describe('searchBooks', () => {
  let container: StartedPostgreSqlContainer;
  let database: Database;

  beforeAll(async () => {
    container = await startPostgres();
    await runMigrations(container.getConnectionUri());
    database = createDatabase(container.getConnectionUri());
    const books = [
      book('m', 'Matilda', ['Roald Dahl'], {
        sourcePopularity: 900,
        editions: [{ sourceRef: 'm', isbn13: '9780141365466', language: 'en' }],
      }),
      book('c', 'Charlie and the Chocolate Factory', ['Roald Dahl'], { sourcePopularity: 800 }),
      book('d', 'Dahl: a life in pictures', ['A. Biographer'], {
        age: { from: 12, to: 14, source: 'rule' },
        kind: 'non-fiction',
      }),
      book('h', "Harry Potter and the Philosopher's Stone", ['J. K. Rowling'], {
        sourcePopularity: 2500,
      }),
      book('e', 'Éclair the dog', ['Zoë Author']),
      book('i', 'ईदगाह', ['प्रेमचंद'], { language: 'hi' }),
      book('g', 'Ganita Prakash', ['NCERT'], {
        kind: 'textbook',
        schoolClass: 6,
        age: { from: 11, to: 12, source: 'class' },
      }),
    ];
    for (const b of books) await upsertBook(database.db, b);
  });

  afterAll(async () => {
    await database?.close();
    await container?.stop();
  });

  const titles = (r: { results: { title: string }[] }) => r.results.map((b) => b.title);

  it('finds a book by title despite a typo', async () => {
    expect(titles(await search(database, 'matilad'))[0]).toBe('Matilda');
    expect(titles(await search(database, 'hary poter'))[0]).toBe(
      "Harry Potter and the Philosopher's Stone",
    );
  });

  it('finds books by an author’s surname and a half-typed word', async () => {
    expect(titles(await search(database, 'dahl'))).toEqual(
      expect.arrayContaining(['Matilda', 'Charlie and the Chocolate Factory']),
    );
    expect(titles(await search(database, 'chocol'))).toEqual(['Charlie and the Chocolate Factory']);
  });

  it('ranks a title match above an author match, then the more-read book first', async () => {
    // "Dahl" starts a title, so that book leads; Dahl's own novels follow by popularity.
    expect(titles(await search(database, 'dahl'))).toEqual([
      'Dahl: a life in pictures',
      'Matilda',
      'Charlie and the Chocolate Factory',
    ]);
    expect(titles(await search(database, 'matilda'))[0]).toBe('Matilda');
  });

  it('ignores accents both ways', async () => {
    expect(titles(await search(database, 'eclair'))).toEqual(['Éclair the dog']);
    expect(titles(await search(database, 'zoe'))).toEqual(['Éclair the dog']);
  });

  it('finds Hindi titles and authors', async () => {
    expect(titles(await search(database, 'ईदगाह'))).toEqual(['ईदगाह']);
    expect(titles(await search(database, 'प्रेमचंद'))).toEqual(['ईदगाह']);
  });

  it('reads an ISBN, with or without hyphens', async () => {
    const result = await search(database, '978-0-14-136546-6');
    expect(result).toMatchObject({ isbn: '9780141365466', total: 1 });
    expect(titles(result)).toEqual(['Matilda']);
  });

  it('applies age, kind, language and class filters to matches', async () => {
    expect(titles(await search(database, 'dahl', { age: 13 }))).toEqual([
      'Dahl: a life in pictures',
    ]);
    expect(titles(await search(database, 'dahl', { kind: 'fiction' }))).not.toContain(
      'Dahl: a life in pictures',
    );
    expect(titles(await search(database, '', { schoolClass: 6 }))).toEqual(['Ganita Prakash']);
    expect(titles(await search(database, '', { language: 'hi' }))).toEqual(['ईदगाह']);
  });

  it('finds an English book in Hindi when it has a Hindi edition', async () => {
    await upsertBook(
      database.db,
      book('h2', 'The Hindi edition test', ['Someone'], {
        editions: [
          { sourceRef: 'h2-en', language: 'en' },
          { sourceRef: 'h2-hi', language: 'hi' },
        ],
      }),
    );
    expect(titles(await search(database, 'hindi edition', { language: 'hi' }))).toEqual([
      'The Hindi edition test',
    ]);
  });

  it('pages through results and reports the total', async () => {
    const first = await search(database, '', { pageSize: 3 });
    const second = await search(database, '', { pageSize: 3, page: 2 });

    expect(first.total).toBe(8); // seven books, plus the one added by the Hindi edition test
    expect(first.results).toHaveLength(3);
    expect(second.results).toHaveLength(3);
    expect(titles(first)[0]).toBe("Harry Potter and the Philosopher's Stone");
    expect(titles(second)).not.toContain(titles(first)[0]);
  });

  it('returns nothing, not everything, for a query that matches nothing', async () => {
    expect(await search(database, 'zzqx')).toMatchObject({ total: 0, results: [] });
  });
});
