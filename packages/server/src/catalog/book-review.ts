import type {
  ReviewAction,
  ReviewEntry,
  ReviewFlag,
  ReviewItem,
  ReviewListQuery,
  ReviewListResponse,
} from '@booknearbuy/shared';
import { desc, eq, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema.js';
import { ALL_WORKS, summarySelect, toSummary, type SummaryRow } from './catalog-queries.js';
import { emailKey } from '../auth/secrets.js';
import { hasMatureTopic } from './classify.js';

type Db = NodePgDatabase<typeof schema>;

/** Who made a change: an editor's account id, or the admin token. */
export type Reviewer = { kind: 'editor'; accountId: string } | { kind: 'token' };
const TOKEN_REVIEWER = 'token';

interface ReviewRow extends SummaryRow {
  subjects: string[];
  age_source: ReviewItem['ageSource'];
  source_popularity: number;
  recent_views: number | string;
  reviewed_at: Date | string | null;
  hidden_at: Date | string | null;
  hidden_reason: string | null;
  total?: number | string;
}

const iso = (value: Date | string | null) => (value ? new Date(value).toISOString() : null);

/** Why a book deserves a second look. Shown on its card in the review tool. */
export function reviewFlags(book: {
  subjects: string[];
  ageSource: string;
  ageFrom: number;
  ageTo: number;
}): ReviewFlag[] {
  const flags: ReviewFlag[] = [];
  if (hasMatureTopic(book.subjects)) flags.push('mature-tag');
  if (book.ageSource === 'rule') flags.push('age-by-rule');
  if (book.ageTo - book.ageFrom >= 5) flags.push('wide-age-range');
  if (book.ageFrom >= 12) flags.push('teen-only');
  return flags;
}

function toReviewItem(row: ReviewRow): ReviewItem {
  const summary = toSummary(row);
  return {
    ...summary,
    subjects: row.subjects,
    ageSource: row.age_source,
    sourcePopularity: row.source_popularity,
    recentViews: Number(row.recent_views),
    flags: reviewFlags({
      subjects: row.subjects,
      ageSource: row.age_source,
      ageFrom: summary.ageFrom,
      ageTo: summary.ageTo,
    }),
    reviewedAt: iso(row.reviewed_at),
    hiddenAt: iso(row.hidden_at),
    hiddenReason: row.hidden_reason,
  };
}

const REVIEW_COLUMNS = sql`, w.subjects, w.age_source, w.source_popularity,
  w.reviewed_at, w.hidden_at, w.hidden_reason,
  coalesce((select sum(s.views) from book_daily_stats s
            where s.work_id = w.id and s.day > current_date - 30), 0) as recent_views`;

/** `like` treats % and _ as wildcards; a title search must match them literally. */
const likeEscape = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The review queue and the two archives. The queue puts first the books most likely to be wrong
 * (teen-only ages, ages guessed by our rules) and, among those, the ones families see most:
 * a mistake there reaches the most children.
 */
export async function listForReview(db: Db, query: ReviewListQuery): Promise<ReviewListResponse> {
  const filters: SQL[] = [];
  if (query.view === 'queue') filters.push(sql`w.reviewed_at is null and w.hidden_at is null`);
  if (query.view === 'reviewed')
    filters.push(sql`w.reviewed_at is not null and w.hidden_at is null`);
  if (query.view === 'hidden') filters.push(sql`w.hidden_at is not null`);
  if (query.q) {
    const text = likeEscape(query.q.toLowerCase());
    filters.push(sql`w.search_text like '%' || catalog_unaccent(${text}) || '%'`);
  }
  const order = {
    queue: sql`(w.age_from >= 12)::int * 2 + (w.age_source = 'rule')::int desc,
               recent_views desc, w.source_popularity desc, w.title`,
    reviewed: sql`w.reviewed_at desc`,
    hidden: sql`w.hidden_at desc`,
  }[query.view];

  const result = await db.execute<ReviewRow>(sql`
    ${summarySelect(sql`${REVIEW_COLUMNS}, count(*) over () as total`, ALL_WORKS)}
    where ${sql.join(filters, sql` and `)}
    order by ${order}
    limit ${query.pageSize} offset ${(query.page - 1) * query.pageSize}`);
  return {
    view: query.view,
    total: result.rows[0] ? Number(result.rows[0].total) : 0,
    page: query.page,
    pageSize: query.pageSize,
    items: result.rows.map(toReviewItem),
  };
}

/** One book as the review tool shows it, hidden or not; null if there is no such book. */
export async function getReviewItem(db: Db, workId: string): Promise<ReviewItem | null> {
  const result = await db.execute<ReviewRow>(sql`
    ${summarySelect(REVIEW_COLUMNS, ALL_WORKS)}
    where w.id = ${workId}::uuid`);
  const row = result.rows[0];
  return row ? toReviewItem(row) : null;
}

/** Every decision about a book, newest first. */
export async function reviewHistory(db: Db, workId: string): Promise<ReviewEntry[]> {
  const rows = await db
    .select()
    .from(schema.bookReviews)
    .where(eq(schema.bookReviews.workId, workId))
    .orderBy(desc(schema.bookReviews.createdAt));
  return rows.map((row) => ({
    id: row.id,
    action: row.action as ReviewEntry['action'],
    ageFrom: row.ageFrom,
    ageTo: row.ageTo,
    reason: row.reason,
    reviewer: row.reviewer === TOKEN_REVIEWER ? 'admin token' : 'editor',
    createdAt: row.createdAt.toISOString(),
  }));
}

/** What each decision changes on the book itself. */
function changesFor(action: ReviewAction, now: Date) {
  switch (action.action) {
    case 'approve':
      return { reviewedAt: now };
    case 'set-age':
      // "editor" makes upsertBook keep this age through every later import.
      return { reviewedAt: now, ageFrom: action.ageFrom, ageTo: action.ageTo, ageSource: 'editor' };
    case 'hide':
      return { reviewedAt: now, hiddenAt: now, hiddenReason: action.reason };
    case 'unhide':
      return { reviewedAt: now, hiddenAt: null, hiddenReason: null };
  }
}

/**
 * Applies one editor decision and records it in the audit trail, in one transaction: either
 * both happen or neither does. False when there is no such book.
 */
export async function applyReview(
  db: Db,
  workId: string,
  action: ReviewAction,
  reviewer: Reviewer,
  now = new Date(),
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(schema.works)
      .set({ ...changesFor(action, now), updatedAt: now })
      .where(eq(schema.works.id, workId))
      .returning({ id: schema.works.id });
    if (updated.length === 0) return false;
    await tx.insert(schema.bookReviews).values({
      workId,
      action: action.action,
      ageFrom: action.action === 'set-age' ? action.ageFrom : null,
      ageTo: action.action === 'set-age' ? action.ageTo : null,
      reason: 'reason' in action ? (action.reason ?? null) : null,
      reviewer: reviewer.kind === 'token' ? TOKEN_REVIEWER : reviewer.accountId,
      createdAt: now,
    });
    return true;
  });
}

/** Makes an account an editor or takes it back. False when no account has this email. */
export async function setEditor(db: Db, email: string, isAdmin: boolean): Promise<boolean> {
  const rows = await db
    .update(schema.accounts)
    .set({ isAdmin })
    .where(eq(schema.accounts.emailKey, emailKey(email)))
    .returning({ id: schema.accounts.id });
  return rows.length > 0;
}
