import type {
  BookDetail,
  BookListQuery,
  BookSummary,
  Cover,
  CoverSize,
  Edition,
  ImportRun,
  SearchQuery,
  SearchResponse,
} from '@booknearbuy/shared';
import { toIsbn13 } from '@booknearbuy/shared';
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

export interface SummaryRow extends Record<string, unknown> {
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

export const toSummary = (row: SummaryRow): BookSummary => ({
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
 *
 * Every public read (lists, search, ISBN lookup, book page, related, trending, recommendations)
 * starts here with the default `from`, so leaving hidden books out once hides them everywhere.
 * PostgreSQL folds the subquery into the outer query, so indexes on works are still used.
 * Only the review tool passes ALL_WORKS, to show editors the hidden books too.
 */
const VISIBLE_WORKS = sql`(select * from works where hidden_at is null)`;
export const ALL_WORKS = sql`works`;
export const summarySelect = (extraColumns: SQL = sql``, from: SQL = VISIBLE_WORKS) => sql`
  select w.id, w.slug, w.title, w.kind, w.age_from, w.age_to, w.language, w.school_class,
         a.names as authors,
         c.edition_id as cover_edition_id, c.width as cover_width,
         c.height as cover_height, c.blurhash as cover_blurhash
         ${extraColumns}
  from ${from} w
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
const SUMMARY_SELECT = summarySelect();

type BookFilters = Pick<BookListQuery, 'age' | 'kind' | 'language' | 'schoolClass'>;

/** Filters shared by lists and search, as SQL conditions on works w. */
function bookFilters(query: BookFilters): SQL[] {
  const filters: SQL[] = [];
  if (query.age !== undefined) filters.push(sql`${query.age} between w.age_from and w.age_to`);
  if (query.kind) filters.push(sql`w.kind = ${query.kind}`);
  if (query.language) {
    // A book counts if any of its editions is in that language: Harry Potter is an English
    // book, but a parent asking for Hindi should still find its Hindi edition.
    filters.push(sql`(w.language = ${query.language} or exists (
      select 1 from editions le where le.work_id = w.id and le.language = ${query.language}))`);
  }
  if (query.schoolClass !== undefined) filters.push(sql`w.school_class = ${query.schoolClass}`);
  return filters;
}

const whereAll = (filters: SQL[]) =>
  filters.length ? sql`where ${sql.join(filters, sql` and `)}` : sql``;

/** Books for a shelf or a browse page. Filters are optional; order is most-read first. */
export async function listBooks(db: Db, query: BookListQuery): Promise<BookSummary[]> {
  const filters = bookFilters(query);
  if (query.hasCover === true) filters.push(sql`c.edition_id is not null`);
  if (query.hasCover === false) filters.push(sql`c.edition_id is null`);
  const result = await db.execute<SummaryRow>(sql`
    ${SUMMARY_SELECT}
    ${whereAll(filters)}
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
  return editionsWhere(db, eq(schema.editions.workId, workId));
}

/** Editions matching `condition`, newest first, each with its stored cover if it has one. */
async function editionsWhere(db: Db, condition: SQL): Promise<Edition[]> {
  const rows = await db
    .select({ edition: schema.editions, cover: schema.covers })
    .from(schema.editions)
    .leftJoin(
      schema.covers,
      sql`${schema.covers.editionId} = ${schema.editions.id} and ${schema.covers.status} = 'stored'`,
    )
    .where(condition)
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
interface DetailRow extends SummaryRow {
  subtitle: string | null;
  subjects: string[];
  age_source: BookDetail['ageSource'];
  school_subject: string | null;
  first_published: number | null;
  source: string;
  source_url: string | null;
  fetched_at: Date;
}

/**
 * The book page's data in one round trip (N8): the card and the work's own columns in one query,
 * the editions in a second sent at the same time. It was three queries in a row, and under load
 * each request held a pool connection three times as long as it needed.
 */
export async function getBookBySlug(db: Db, slug: string): Promise<BookDetail | null> {
  const [result, editions] = await Promise.all([
    db.execute<DetailRow>(sql`
      ${summarySelect(sql`, w.subtitle, w.subjects, w.age_source, w.school_subject,
        w.first_published, w.source, w.source_url, w.fetched_at`)}
      where w.slug = ${slug} limit 1`),
    editionsWhere(db, sql`${schema.editions.workId} = (select id from works where slug = ${slug})`),
  ]);
  const row = result.rows[0];
  if (!row) return null;
  return {
    ...toSummary(row),
    subtitle: row.subtitle,
    subjects: row.subjects,
    ageSource: row.age_source,
    schoolSubject: row.school_subject,
    firstPublished: row.first_published,
    source: row.source,
    sourceUrl: row.source_url,
    fetchedAt: new Date(row.fetched_at).toISOString(),
    editions,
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

// ---------------------------------------------------------------------------------------------
// Search

/** Below this, a typo match is too loose to show ("cat" should not match "chat noir"). */
export const TYPO_THRESHOLD = 0.5;

/**
 * Words of a query, ready for PostgreSQL's to_tsquery: "Harry Pot" becomes "harry & pot:*", so
 * every word must appear and the last one may be half-typed. Only letters, marks and digits
 * survive, so the text cannot carry tsquery operators; it is still sent as a parameter.
 */
export function toPrefixQuery(text: string): string | null {
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 8);
  if (words.length === 0) return null;
  return words.map((word, i) => (i === words.length - 1 ? `${word}:*` : word)).join(' & ');
}

interface SearchRow extends SummaryRow {
  total: string;
}

/**
 * Finds books for a query. Three ways to match, best first:
 * - the query is an ISBN: that edition's book, nothing else;
 * - every word appears (title counts most, then authors, then subjects);
 * - the words are close enough to the title or author to be a typo ("matilad", "rowlling").
 * Ranking adds the text match, the typo closeness, a bonus for an exact or starting title and a
 * small nudge for books many people read. Filters narrow every kind of match.
 */
export async function searchBooks(db: Db, query: SearchQuery): Promise<SearchResponse> {
  const page = { page: query.page, pageSize: query.pageSize };
  const isbn = toIsbn13(query.q);
  if (isbn) {
    const found = await getEditionByIsbn(db, isbn);
    return {
      query: query.q,
      isbn,
      total: found ? 1 : 0,
      ...page,
      results: found ? [found.book] : [],
    };
  }

  const filters = bookFilters(query);
  const prefix = toPrefixQuery(query.q);
  const offset = (query.page - 1) * query.pageSize;

  // No words: browse the filtered books, most-read first.
  if (!prefix) {
    const result = await db.execute<SearchRow>(sql`
      ${summarySelect(sql`, count(*) over () as total`)}
      ${whereAll(filters)}
      order by w.source_popularity desc, w.title
      limit ${query.pageSize} offset ${offset}`);
    return toSearchResponse(query, null, result.rows);
  }

  return db.transaction(async (tx) => {
    // `<%` uses this threshold, and only for this transaction.
    await tx.execute(
      sql`select set_config('pg_trgm.word_similarity_threshold', ${String(TYPO_THRESHOLD)}, true)`,
    );
    const result = await tx.execute<SearchRow>(sql`
      with q as (
        select to_tsquery('simple', catalog_unaccent(${prefix})) as words,
               lower(catalog_unaccent(${query.q})) as text
      ),
      matches as (
        select w.id,
               ts_rank_cd(w.search_document, q.words, 32)
               + word_similarity(q.text, w.search_text)
               + case
                   when lower(catalog_unaccent(w.title)) = q.text then 1
                   when lower(catalog_unaccent(w.title)) like q.text || '%' then 0.4
                   else 0
                 end
               + ln(1 + w.source_popularity) / 40 as score
        from works w, q
        where (w.search_document @@ q.words or q.text <% w.search_text)
          ${filters.length ? sql`and ${sql.join(filters, sql` and `)}` : sql``}
      )
      ${summarySelect(sql`, count(*) over () as total`)}
      join matches m on m.id = w.id
      order by m.score desc, w.source_popularity desc, w.title
      limit ${query.pageSize} offset ${offset}`);
    return toSearchResponse(query, null, result.rows);
  });
}

function toSearchResponse(
  query: SearchQuery,
  isbn: string | null,
  rows: SearchRow[],
): SearchResponse {
  return {
    query: query.q,
    isbn,
    total: rows[0] ? Number(rows[0].total) : 0,
    page: query.page,
    pageSize: query.pageSize,
    results: rows.map(toSummary),
  };
}

// ---------------------------------------------------------------------------------------------
// From anonymous counts

/** A pair must have been seen together this often before we show it: one visit proves little. */
export const MIN_TOGETHER = 2;

/**
 * "Readers who liked this also read": two anonymous sources, in this order.
 * 1. Our own: books most often opened in the same visit as this one (book_pairs).
 * 2. Public: books the same goodbooks-10k readers also read (work_also_read, built by the ML
 *    service in R4). Covers the many books our own visitors have not opened together yet.
 * A book in both lists appears once, at its first place. Reading ages must overlap, so a picture
 * book never leads to a teen novel; hidden books are left out by summarySelect.
 */
export async function relatedBooks(db: Db, workId: string, limit = 12): Promise<BookSummary[]> {
  const result = await db.execute<SummaryRow>(sql`
    with source as (select id, age_from, age_to from works where id = ${workId}),
    candidates as (
      select case when p.work_a = s.id then p.work_b else p.work_a end as id,
             0 as tier, -p.together as place
      from book_pairs p, source s
      where (p.work_a = s.id or p.work_b = s.id) and p.together >= ${MIN_TOGETHER}
      union all
      select a.other_id, 1, a.rank from work_also_read a, source s where a.work_id = s.id
    ),
    related as (
      select distinct on (id) id, tier, place from candidates order by id, tier, place
    )
    ${summarySelect(sql`, r.tier, r.place`)}
    join related r on r.id = w.id
    join source s on w.age_from <= s.age_to and w.age_to >= s.age_from
    order by r.tier, r.place, w.source_popularity desc
    limit ${limit}`);
  return result.rows.map(toSummary);
}

/**
 * "More like this" (R3): books whose text is closest to this one's, precomputed by the ML
 * service into work_similar. Ages are checked again here, because an editor may have changed
 * one since the lists were built; hidden books are left out by summarySelect.
 */
export async function similarBooks(db: Db, workId: string, limit = 12): Promise<BookSummary[]> {
  const result = await db.execute<SummaryRow>(sql`
    with source as (select id, age_from, age_to from works where id = ${workId}),
    closest as (
      select s.similar_id as id, s.rank from work_similar s, source
      where s.work_id = source.id
    )
    ${summarySelect(sql`, sm.rank`)}
    join closest sm on sm.id = w.id
    join source s on w.age_from <= s.age_to and w.age_to >= s.age_from
    order by sm.rank
    limit ${limit}`);
  return result.rows.map(toSummary);
}

/** Most opened in the last few days, optionally only books that suit a given age. */
export async function trendingBooks(
  db: Db,
  query: { age?: number; days: number; limit: number },
): Promise<BookSummary[]> {
  const filters = bookFilters({ age: query.age });
  const result = await db.execute<SummaryRow>(sql`
    with recent as (
      select work_id, sum(views + 2 * search_clicks) as score
      from book_daily_stats
      where day > current_date - ${query.days}::int
      group by work_id
    )
    ${summarySelect(sql`, r.score`)}
    join recent r on r.work_id = w.id
    ${whereAll(filters)}
    order by r.score desc, w.source_popularity desc
    limit ${query.limit}`);
  return result.rows.map(toSummary);
}

/** Book cards for these ids, in the same order; unknown ids are skipped. */
export async function summariesByIds(db: Db, ids: string[]): Promise<BookSummary[]> {
  const valid = ids.filter((id) => /^[0-9a-f-]{36}$/.test(id));
  if (valid.length === 0) return [];
  const result = await db.execute<SummaryRow>(sql`
    ${SUMMARY_SELECT}
    where w.id in (${sql.join(
      valid.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})`);
  const byId = new Map(result.rows.map((row) => [row.id, toSummary(row)]));
  return valid.flatMap((id) => byId.get(id) ?? []);
}
