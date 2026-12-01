import type {
  BookDetail,
  BookListQuery,
  BookSummary,
  Cover,
  CoverSize,
  Edition,
  ImportRun,
} from '@booknearbuy/shared';
import { desc, eq, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema.js';

type Db = NodePgDatabase<typeof schema>;

/**
 * Same-origin path of a stored cover. The web app forwards /covers/* to the API, which reads
 * the file from our storage: browsers never load a cover from another site.
 */
export const coverPath = (editionId: string, size: CoverSize) =>
  `/covers/${editionId}/${size}.webp`;

function toCover(
  editionId: string | null,
  width: number | null,
  height: number | null,
  blurhash: string | null,
): Cover | null {
  if (!editionId || !width || !height) return null;
  return {
    thumb: coverPath(editionId, 'thumb'),
    card: coverPath(editionId, 'card'),
    large: coverPath(editionId, 'large'),
    width,
    height,
    blurhash,
  };
}

interface SummaryRow extends Record<string, unknown> {
  id: string;
  slug: string;
  title: string;
  kind: BookSummary['kind'];
  age_from: number;
  age_to: number;
  language: string;
  school_class: number | null;
  authors: string[] | null;
  cover_edition_id: string | null;
  cover_width: number | null;
  cover_height: number | null;
  cover_blurhash: string | null;
}

const toSummary = (row: SummaryRow): BookSummary => ({
  id: row.id,
  slug: row.slug,
  title: row.title,
  authors: row.authors ?? [],
  kind: row.kind,
  ageFrom: row.age_from,
  ageTo: row.age_to,
  language: row.language,
  schoolClass: row.school_class,
  cover: toCover(row.cover_edition_id, row.cover_width, row.cover_height, row.cover_blurhash),
});

/**
 * The columns every book card needs. Authors come in order; the cover is the newest edition
 * that has a stored one. LATERAL lets each subquery see the work it belongs to.
 */
const SUMMARY_SELECT = sql`
  select w.id, w.slug, w.title, w.kind, w.age_from, w.age_to, w.language, w.school_class,
         a.names as authors,
         c.edition_id as cover_edition_id, c.width as cover_width,
         c.height as cover_height, c.blurhash as cover_blurhash
  from works w
  left join lateral (
    select array_agg(au.name order by wa.position) as names
    from work_authors wa join authors au on au.id = wa.author_id
    where wa.work_id = w.id
  ) a on true
  left join lateral (
    select cv.edition_id, cv.width, cv.height, cv.blurhash
    from editions e join covers cv on cv.edition_id = e.id and cv.status = 'stored'
    where e.work_id = w.id
    order by e.published_year desc nulls last
    limit 1
  ) c on true`;

/** Books for a shelf or a browse page. Filters are optional; order is most-read first. */
export async function listBooks(db: Db, query: BookListQuery): Promise<BookSummary[]> {
  const filters: SQL[] = [];
  if (query.age !== undefined) filters.push(sql`${query.age} between w.age_from and w.age_to`);
  if (query.kind) filters.push(sql`w.kind = ${query.kind}`);
  if (query.language) filters.push(sql`w.language = ${query.language}`);
  if (query.schoolClass !== undefined) filters.push(sql`w.school_class = ${query.schoolClass}`);
  if (query.hasCover === true) filters.push(sql`c.edition_id is not null`);
  if (query.hasCover === false) filters.push(sql`c.edition_id is null`);
  const where = filters.length ? sql`where ${sql.join(filters, sql` and `)}` : sql``;

  const result = await db.execute<SummaryRow>(sql`
    ${SUMMARY_SELECT}
    ${where}
    order by w.source_popularity desc, w.title
    limit ${query.limit}`);
  return result.rows.map(toSummary);
}

async function summaryWhere(db: Db, condition: SQL): Promise<BookSummary | null> {
  const result = await db.execute<SummaryRow>(sql`${SUMMARY_SELECT} where ${condition} limit 1`);
  const row = result.rows[0];
  return row ? toSummary(row) : null;
}

async function editionsOf(db: Db, workId: string): Promise<Edition[]> {
  const rows = await db
    .select({ edition: schema.editions, cover: schema.covers })
    .from(schema.editions)
    .leftJoin(
      schema.covers,
      sql`${schema.covers.editionId} = ${schema.editions.id} and ${schema.covers.status} = 'stored'`,
    )
    .where(eq(schema.editions.workId, workId))
    .orderBy(sql`${schema.editions.publishedYear} desc nulls last`);
  return rows.map(({ edition, cover }) => ({
    id: edition.id,
    isbn13: edition.isbn13,
    title: edition.title,
    publisher: edition.publisher,
    publishedYear: edition.publishedYear,
    pages: edition.pages,
    format: edition.format,
    language: edition.language,
    cover: toCover(
      cover ? edition.id : null,
      cover?.width ?? null,
      cover?.height ?? null,
      cover?.blurhash ?? null,
    ),
  }));
}

/** Everything the book page shows, or null when there is no such book. */
export async function getBookBySlug(db: Db, slug: string): Promise<BookDetail | null> {
  const summary = await summaryWhere(db, sql`w.slug = ${slug}`);
  if (!summary) return null;
  const [work] = await db.select().from(schema.works).where(eq(schema.works.id, summary.id));
  if (!work) return null;
  return {
    ...summary,
    subtitle: work.subtitle,
    subjects: work.subjects,
    ageSource: work.ageSource as BookDetail['ageSource'],
    schoolSubject: work.schoolSubject,
    firstPublished: work.firstPublished,
    source: work.source,
    sourceUrl: work.sourceUrl,
    fetchedAt: work.fetchedAt.toISOString(),
    editions: await editionsOf(db, work.id),
  };
}

/** One printing by ISBN, with the book it belongs to. */
export async function getEditionByIsbn(
  db: Db,
  isbn13: string,
): Promise<{ edition: Edition; book: BookSummary } | null> {
  const [row] = await db
    .select({ workId: schema.editions.workId })
    .from(schema.editions)
    .where(eq(schema.editions.isbn13, isbn13));
  if (!row) return null;
  const book = await summaryWhere(db, sql`w.id = ${row.workId}`);
  const edition = (await editionsOf(db, row.workId)).find((e) => e.isbn13 === isbn13);
  return book && edition ? { edition, book } : null;
}

/** Where the files of an edition's stored cover live, or null when it has none. */
export async function storedCoverPrefix(db: Db, editionId: string): Promise<string | null> {
  const [row] = await db
    .select({ prefix: schema.covers.storagePrefix })
    .from(schema.covers)
    .where(sql`${schema.covers.editionId} = ${editionId} and ${schema.covers.status} = 'stored'`);
  return row?.prefix ?? null;
}

// ---------------------------------------------------------------------------------------------
// Import runs

type RunRow = typeof schema.importRuns.$inferSelect;

const toImportRun = (row: RunRow): ImportRun => ({
  id: row.id,
  kind: row.kind as ImportRun['kind'],
  status: row.status as ImportRun['status'],
  label: row.label,
  jobsTotal: row.jobsTotal,
  jobsDone: row.jobsDone,
  seen: row.seen,
  added: row.added,
  updated: row.updated,
  skipped: row.skipped,
  failed: row.failed,
  createdAt: row.createdAt.toISOString(),
  finishedAt: row.finishedAt?.toISOString() ?? null,
});

export async function createImportRun(
  db: Db,
  run: {
    kind: ImportRun['kind'];
    label: string;
    jobsTotal: number;
    params?: Record<string, unknown>;
  },
): Promise<ImportRun> {
  const [row] = await db
    .insert(schema.importRuns)
    .values({ ...run, params: run.params ?? {} })
    .returning();
  if (!row) throw new Error('Could not create import run');
  return toImportRun(row);
}

export async function getImportRun(db: Db, id: string): Promise<ImportRun | null> {
  const [row] = await db.select().from(schema.importRuns).where(eq(schema.importRuns.id, id));
  return row ? toImportRun(row) : null;
}

export async function listImportRuns(db: Db, limit = 20): Promise<ImportRun[]> {
  const rows = await db
    .select()
    .from(schema.importRuns)
    .orderBy(desc(schema.importRuns.createdAt))
    .limit(limit);
  return rows.map(toImportRun);
}
