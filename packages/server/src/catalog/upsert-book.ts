import type { AgeSource, BookKind } from '@booknearbuy/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema.js';
import { authorKey, makeSlug } from './classify.js';

/** A book as every importer hands it over, already cleaned and classified. */
export interface NormalizedBook {
  source: string;
  sourceRef: string;
  sourceUrl?: string | null;
  rawKey?: string | null;
  title: string;
  subtitle?: string | null;
  authors: string[];
  subjects: string[];
  kind: BookKind;
  age: { from: number; to: number; source: AgeSource };
  language: string;
  schoolClass?: number | null;
  schoolSubject?: string | null;
  firstPublished?: number | null;
  sourcePopularity?: number;
  editions: NormalizedEdition[];
}

export interface NormalizedEdition {
  sourceRef: string;
  isbn13?: string | null;
  title?: string | null;
  publisher?: string | null;
  publishedYear?: number | null;
  pages?: number | null;
  format?: string | null;
  language: string;
  /** Where to copy the cover from, once. */
  coverSourceUrl?: string | null;
}

export interface UpsertResult {
  workId: string;
  slug: string;
  added: boolean;
  /** Cover rows waiting to be fetched; the caller queues one job for each. */
  pendingCoverIds: string[];
  /** Editions not saved because their ISBN already belongs to another book. */
  skippedEditions: string[];
}

type Db = NodePgDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Smallint columns hold up to 32767; anything outside a sane range is dropped, not stored. */
const sane = (value: number | null | undefined, min: number, max: number) =>
  value != null && Number.isInteger(value) && value >= min && value <= max ? value : null;

/**
 * The single write path for books. Every importer (seed, CSV, ISBN lookup) calls this, so the
 * rules for merging live in one place. Running it twice with the same book changes nothing.
 */
export async function upsertBook(
  db: Db,
  book: NormalizedBook,
  now = new Date(),
): Promise<UpsertResult> {
  return db.transaction(async (tx) => {
    const { workId, slug, added } = await upsertWork(tx, book, now);
    await replaceAuthors(tx, workId, book.authors);

    const pendingCoverIds: string[] = [];
    const skippedEditions: string[] = [];
    for (const edition of book.editions) {
      const editionId = await upsertEdition(tx, workId, book.source, edition, now);
      if (!editionId) {
        skippedEditions.push(edition.isbn13 ?? edition.sourceRef);
        continue;
      }
      const coverId = await ensureCover(tx, editionId, edition.coverSourceUrl);
      if (coverId) pendingCoverIds.push(coverId);
    }
    return { workId, slug, added, pendingCoverIds, skippedEditions };
  });
}

async function upsertWork(tx: Tx, book: NormalizedBook, now: Date) {
  const values = {
    title: book.title.trim(),
    subtitle: book.subtitle?.trim() || null,
    kind: book.kind,
    ageFrom: book.age.from,
    ageTo: book.age.to,
    ageSource: book.age.source,
    language: book.language,
    subjects: book.subjects,
    // Copied onto the work so search needs no join; the authors table stays the source.
    authorNames: [...uniqueAuthors(book.authors).values()].join(', '),
    schoolClass: book.schoolClass ?? null,
    schoolSubject: book.schoolSubject ?? null,
    firstPublished: sane(book.firstPublished, 1450, now.getFullYear() + 1),
    sourcePopularity: book.sourcePopularity ?? 0,
    sourceUrl: book.sourceUrl ?? null,
    rawKey: book.rawKey ?? null,
    fetchedAt: now,
  };
  const [row] = await tx
    .insert(schema.works)
    .values({
      ...values,
      slug: makeSlug(book.title, book.sourceRef),
      source: book.source,
      sourceRef: book.sourceRef,
    })
    .onConflictDoUpdate({
      target: [schema.works.source, schema.works.sourceRef],
      // An age an editor set in the review tool wins over any later import. Hidden books stay
      // hidden too: the hidden columns are simply never written here.
      set: { ...values, ...keepEditorAge(), updatedAt: now },
    })
    // In Postgres, xmax is 0 on a row this statement inserted, and set when it updated one.
    .returning({ id: schema.works.id, slug: schema.works.slug, added: sql<boolean>`(xmax = 0)` });
  if (!row) throw new Error(`Could not save work ${book.source}:${book.sourceRef}`);
  return { workId: row.id, slug: row.slug, added: row.added };
}

/**
 * In ON CONFLICT DO UPDATE, a plain column name means the row already stored and `excluded`
 * means the row we tried to insert. So: keep the stored age if an editor set it.
 */
function keepEditorAge() {
  // Column names are fixed literals below, never input, so building raw SQL here is safe.
  const keep = (column: 'age_from' | 'age_to' | 'age_source') =>
    sql.raw(
      `CASE WHEN works.age_source = 'editor' THEN works.${column} ELSE excluded.${column} END`,
    );
  return {
    ageFrom: keep('age_from'),
    ageTo: keep('age_to'),
    ageSource: keep('age_source'),
  };
}

/** Author names keyed by authorKey, first spelling wins, in the order given. */
function uniqueAuthors(names: string[]): Map<string, string> {
  const unique = new Map<string, string>();
  for (const name of names.map((n) => n.trim()).filter(Boolean)) {
    const key = authorKey(name);
    if (key && !unique.has(key)) unique.set(key, name);
  }
  return unique;
}

async function replaceAuthors(tx: Tx, workId: string, names: string[]) {
  await tx.delete(schema.workAuthors).where(eq(schema.workAuthors.workId, workId));
  const unique = uniqueAuthors(names);
  let position = 0;
  for (const [nameKey, name] of unique) {
    await tx.insert(schema.authors).values({ name, nameKey }).onConflictDoNothing();
    const [author] = await tx
      .select({ id: schema.authors.id })
      .from(schema.authors)
      .where(eq(schema.authors.nameKey, nameKey));
    if (author) {
      await tx
        .insert(schema.workAuthors)
        .values({ workId, authorId: author.id, position: position++ });
    }
  }
}

/** Returns the edition id, or null when its ISBN already belongs to a different book. */
async function upsertEdition(
  tx: Tx,
  workId: string,
  source: string,
  edition: NormalizedEdition,
  now: Date,
): Promise<string | null> {
  if (edition.isbn13) {
    const [owner] = await tx
      .select({
        id: schema.editions.id,
        source: schema.editions.source,
        sourceRef: schema.editions.sourceRef,
      })
      .from(schema.editions)
      .where(eq(schema.editions.isbn13, edition.isbn13));
    if (owner && (owner.source !== source || owner.sourceRef !== edition.sourceRef)) return null;
  }

  const values = {
    workId,
    isbn13: edition.isbn13 ?? null,
    title: edition.title?.trim() || null,
    publisher: edition.publisher?.trim() || null,
    publishedYear: sane(edition.publishedYear, 1450, now.getFullYear() + 1),
    pages: sane(edition.pages, 1, 5000),
    format: edition.format?.trim() || null,
    language: edition.language,
    fetchedAt: now,
  };
  const [row] = await tx
    .insert(schema.editions)
    .values({ ...values, source, sourceRef: edition.sourceRef })
    .onConflictDoUpdate({
      target: [schema.editions.source, schema.editions.sourceRef],
      set: { ...values, updatedAt: now },
    })
    .returning({ id: schema.editions.id });
  return row?.id ?? null;
}

/** Creates a pending cover the first time we see an image for this edition; never re-fetches. */
async function ensureCover(
  tx: Tx,
  editionId: string,
  sourceUrl?: string | null,
): Promise<string | null> {
  if (!sourceUrl) return null;
  const [row] = await tx
    .insert(schema.covers)
    .values({ editionId, sourceUrl })
    .onConflictDoNothing({ target: schema.covers.editionId })
    .returning({ id: schema.covers.id });
  return row?.id ?? null;
}

/** Adds to an import run's counters atomically, safe when many jobs report at once. */
export async function addToImportRun(
  db: Db,
  runId: string,
  delta: Partial<Record<'seen' | 'added' | 'updated' | 'skipped' | 'failed' | 'jobsDone', number>>,
): Promise<void> {
  const r = schema.importRuns;
  await db
    .update(r)
    .set({
      seen: sql`${r.seen} + ${delta.seen ?? 0}`,
      added: sql`${r.added} + ${delta.added ?? 0}`,
      updated: sql`${r.updated} + ${delta.updated ?? 0}`,
      skipped: sql`${r.skipped} + ${delta.skipped ?? 0}`,
      failed: sql`${r.failed} + ${delta.failed ?? 0}`,
      jobsDone: sql`${r.jobsDone} + ${delta.jobsDone ?? 0}`,
    })
    .where(eq(r.id, runId));
  // When the last job reports in, the run is finished.
  await db
    .update(r)
    .set({ status: 'done', finishedAt: sql`now()` })
    .where(and(eq(r.id, runId), eq(r.status, 'running'), sql`${r.jobsDone} >= ${r.jobsTotal}`));
}
