import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/** PostgreSQL's text-search document type; Drizzle has no built-in for it. */
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

/** Small key/value table for application metadata. */
export const appMeta = pgTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: updatedAt(),
});

/**
 * A work is "the book" (Matilda), whatever the printing. Every work is for readers aged 6 to 14:
 * the check constraint makes it impossible to store anything else.
 */
export const works = pgTable(
  'works',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Stable, readable id for URLs: /books/matilda-ol45883w */
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    subtitle: text('subtitle'),
    kind: text('kind').notNull(),
    ageFrom: smallint('age_from').notNull(),
    ageTo: smallint('age_to').notNull(),
    ageSource: text('age_source').notNull(),
    /** Main language of the work, BCP 47 ("en", "hi"). */
    language: text('language').notNull(),
    subjects: text('subjects')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Author names in order, copied here so search needs no join. Kept in step by upsertBook. */
    authorNames: text('author_names').notNull().default(''),
    /**
     * Search columns, computed by PostgreSQL from the columns above (functions in migration
     * 0004). The document weights title A, authors B, subjects C; the text feeds typo matching.
     */
    searchDocument: tsvector('search_document').generatedAlwaysAs(
      sql`catalog_search_document(title, author_names, subjects)`,
    ),
    searchText: text('search_text').generatedAlwaysAs(
      sql`catalog_search_text(title, author_names)`,
    ),
    schoolClass: smallint('school_class'),
    schoolSubject: text('school_subject'),
    firstPublished: smallint('first_published'),
    /** How many readers logged it at the source; orders lists until we have our own signals. */
    sourcePopularity: integer('source_popularity').notNull().default(0),
    source: text('source').notNull(),
    sourceRef: text('source_ref').notNull(),
    sourceUrl: text('source_url'),
    /** Object-storage key of the raw record this row was built from, to re-process later. */
    rawKey: text('raw_key'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('works_source_ref_uq').on(t.source, t.sourceRef),
    index('works_age_idx').on(t.ageFrom, t.ageTo),
    index('works_class_idx').on(t.schoolClass),
    index('works_search_document_idx').using('gin', t.searchDocument),
    index('works_search_text_trgm_idx').using('gin', sql`${t.searchText} gin_trgm_ops`),
    check(
      'works_age_range_ck',
      sql`${t.ageFrom} >= 6 AND ${t.ageTo} <= 14 AND ${t.ageFrom} <= ${t.ageTo}`,
    ),
    check(
      'works_kind_ck',
      sql`${t.kind} IN ('fiction', 'picture-book', 'non-fiction', 'textbook', 'poetry', 'comics')`,
    ),
    check('works_age_source_ck', sql`${t.ageSource} IN ('source', 'rule', 'class')`),
    check('works_class_ck', sql`${t.schoolClass} BETWEEN 1 AND 9`),
  ],
);

export const authors = pgTable('authors', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  /** Lower-case name without punctuation: "J. K. Rowling" and "J.K. Rowling" are one author. */
  nameKey: text('name_key').notNull().unique(),
  createdAt: createdAt(),
});

export const workAuthors = pgTable(
  'work_authors',
  {
    workId: uuid('work_id')
      .notNull()
      .references(() => works.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id')
      .notNull()
      .references(() => authors.id, { onDelete: 'cascade' }),
    position: smallint('position').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workId, t.authorId] }),
    index('work_authors_author_idx').on(t.authorId),
  ],
);

/**
 * One printing of a work. ISBN-13 is the key when there is one; many Indian books (NCERT
 * textbooks, small publishers) have none, so it may be empty but is unique when present.
 */
export const editions = pgTable(
  'editions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workId: uuid('work_id')
      .notNull()
      .references(() => works.id, { onDelete: 'cascade' }),
    isbn13: text('isbn13').unique(),
    title: text('title'),
    publisher: text('publisher'),
    publishedYear: smallint('published_year'),
    pages: smallint('pages'),
    format: text('format'),
    language: text('language').notNull(),
    source: text('source').notNull(),
    sourceRef: text('source_ref').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('editions_source_ref_uq').on(t.source, t.sourceRef),
    index('editions_work_idx').on(t.workId),
    check('editions_isbn13_ck', sql`${t.isbn13} ~ '^97[89][0-9]{10}$'`),
  ],
);

/** A cover we copied into our own storage. The image itself never goes in the database. */
export const covers = pgTable(
  'covers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    editionId: uuid('edition_id')
      .notNull()
      .unique()
      .references(() => editions.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    /** Where we got it, e.g. https://covers.openlibrary.org/b/id/123-L.jpg?default=false */
    sourceUrl: text('source_url').notNull(),
    /** Prefix in object storage; sizes live at <prefix>/thumb.webp, card.webp, large.webp. */
    storagePrefix: text('storage_prefix'),
    width: smallint('width'),
    height: smallint('height'),
    blurhash: text('blurhash'),
    error: text('error'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check('covers_status_ck', sql`${t.status} IN ('pending', 'stored', 'missing', 'failed')`),
  ],
);

/**
 * One import (a seed, a CSV file, a batch of ISBNs). Jobs add to the counters with
 * `counter = counter + n`, which stays correct when several jobs finish at once.
 */
export const importRuns = pgTable(
  'import_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('running'),
    label: text('label').notNull(),
    params: jsonb('params').notNull().default({}),
    jobsTotal: integer('jobs_total').notNull().default(0),
    jobsDone: integer('jobs_done').notNull().default(0),
    seen: integer('seen').notNull().default(0),
    added: integer('added').notNull().default(0),
    updated: integer('updated').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    createdAt: createdAt(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    check('import_runs_kind_ck', sql`${t.kind} IN ('seed', 'csv', 'isbn', 'reprocess')`),
    check('import_runs_status_ck', sql`${t.status} IN ('running', 'done', 'failed')`),
  ],
);
