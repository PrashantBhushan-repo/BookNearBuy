import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyReview, reviewFlags } from '../src/catalog/book-review.js';
import { deleteWorkBySource } from '../src/catalog/catalog-records.js';
import { addToImportRun, upsertBook, type NormalizedBook } from '../src/catalog/upsert-book.js';
import { createDatabase, type Database } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { authors, covers, editions, importRuns, works } from '../src/db/schema.js';
import { startPostgres } from '../src/testing/index.js';

const puffinEdition = {
  sourceRef: '/books/OL1M',
  isbn13: '9780141365466',
  publisher: 'Puffin',
  publishedYear: 2016,
  pages: 256,
  language: 'en',
  coverSourceUrl: 'https://covers.openlibrary.org/b/id/1-L.jpg?default=false',
};

const matilda: NormalizedBook = {
  source: 'open-library',
  sourceRef: '/works/OL45883W',
  title: 'Matilda',
  authors: ['Roald Dahl', 'Roald  Dahl'],
  subjects: ['Juvenile fiction', 'Schools'],
  kind: 'fiction',
  age: { from: 7, to: 11, source: 'rule' },
  language: 'en',
  firstPublished: 1988,
  sourcePopularity: 900,
  editions: [puffinEdition],
};

describe('upsertBook', () => {
  let container: StartedPostgreSqlContainer;
  let database: Database;

  beforeAll(async () => {
    container = await startPostgres();
    await runMigrations(container.getConnectionUri());
    database = createDatabase(container.getConnectionUri());
  });

  afterAll(async () => {
    await database?.close();
    await container?.stop();
  });

  it('adds a book with its author, edition and a pending cover', async () => {
    const result = await upsertBook(database.db, matilda);

    expect(result).toMatchObject({ added: true, slug: 'matilda-ol45883w', skippedEditions: [] });
    expect(result.pendingCoverIds).toHaveLength(1);
    expect(await database.db.select().from(authors)).toHaveLength(1);
    const [edition] = await database.db.select().from(editions);
    expect(edition).toMatchObject({ isbn13: '9780141365466', pages: 256, workId: result.workId });
  });

  it('updates the same book instead of copying it, and does not fetch the cover again', async () => {
    const result = await upsertBook(database.db, { ...matilda, title: 'Matilda (Puffin)' });

    expect(result).toMatchObject({ added: false, pendingCoverIds: [] });
    expect(await database.db.select().from(works)).toHaveLength(1);
    expect(await database.db.select().from(covers)).toHaveLength(1);
    const [work] = await database.db.select().from(works);
    expect(work?.title).toBe('Matilda (Puffin)');
  });

  it('skips an edition whose ISBN already belongs to another book', async () => {
    const result = await upsertBook(database.db, {
      ...matilda,
      sourceRef: '/works/OL999W',
      title: 'Matilda, a duplicate record',
      editions: [{ ...puffinEdition, sourceRef: '/books/OL999M' }],
    });

    expect(result.skippedEditions).toEqual(['9780141365466']);
    expect(await database.db.select().from(editions)).toHaveLength(1);
  });

  it('stores a textbook without an ISBN', async () => {
    const result = await upsertBook(database.db, {
      source: 'ncert',
      sourceRef: 'fegp1',
      title: 'Ganita Prakash',
      authors: [],
      subjects: ['Mathematics'],
      kind: 'textbook',
      age: { from: 11, to: 12, source: 'class' },
      language: 'en',
      schoolClass: 6,
      schoolSubject: 'Mathematics',
      editions: [{ sourceRef: 'fegp1', language: 'en', publisher: 'NCERT' }],
    });

    const [edition] = await database.db
      .select()
      .from(editions)
      .where(eq(editions.workId, result.workId));
    expect(edition?.isbn13).toBeNull();
  });

  it('lets the database refuse a reading age outside 6 to 14', async () => {
    await expect(
      upsertBook(database.db, {
        ...matilda,
        sourceRef: '/works/OL2W',
        age: { from: 15, to: 18, source: 'rule' },
        editions: [],
      }),
    ).rejects.toThrow();
  });

  it('counts an import run and closes it when the last job reports', async () => {
    const [run] = await database.db
      .insert(importRuns)
      .values({ kind: 'seed', label: 'test', jobsTotal: 2 })
      .returning();
    if (!run) throw new Error('no run');

    await addToImportRun(database.db, run.id, { seen: 100, added: 60, skipped: 40, jobsDone: 1 });
    let [row] = await database.db.select().from(importRuns).where(eq(importRuns.id, run.id));
    expect(row).toMatchObject({ seen: 100, added: 60, status: 'running' });

    await addToImportRun(database.db, run.id, { seen: 50, added: 50, jobsDone: 1 });
    [row] = await database.db.select().from(importRuns).where(eq(importRuns.id, run.id));
    expect(row).toMatchObject({ seen: 150, added: 110, status: 'done' });
    expect(row?.finishedAt).not.toBeNull();
  });

  it('never lets the rules remove a book an editor has reviewed', async () => {
    const book = { ...matilda, sourceRef: '/works/OL-reviewed', editions: [] };
    const { workId } = await upsertBook(database.db, book);
    await applyReview(database.db, workId, { action: 'approve' }, { kind: 'token' });
    expect(await deleteWorkBySource(database.db, book.source, book.sourceRef)).toBe(false);

    const unreviewed = { ...matilda, sourceRef: '/works/OL-unreviewed', editions: [] };
    await upsertBook(database.db, unreviewed);
    expect(await deleteWorkBySource(database.db, unreviewed.source, unreviewed.sourceRef)).toBe(
      true,
    );
  });
});

describe('reviewFlags', () => {
  it('flags the books most likely to be wrong', () => {
    expect(
      reviewFlags({ subjects: ['Romance', 'Adult'], ageSource: 'rule', ageFrom: 12, ageTo: 14 }),
    ).toEqual(['mature-tag', 'age-by-rule', 'teen-only']);
    expect(
      reviewFlags({ subjects: ['Juvenile fiction'], ageSource: 'source', ageFrom: 6, ageTo: 12 }),
    ).toEqual(['wide-age-range']);
    expect(
      reviewFlags({ subjects: ['Picture books'], ageSource: 'editor', ageFrom: 6, ageTo: 7 }),
    ).toEqual([]);
  });
});
