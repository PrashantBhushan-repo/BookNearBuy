import { inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema.js';

type Db = NodePgDatabase<typeof schema>;

export interface BookCounts {
  views: number;
  searchClicks: number;
}

/** Keeps only ids of books that exist: a deleted book or a made-up id is ignored, not an error. */
async function existingWorkIds(db: Db, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: schema.works.id })
    .from(schema.works)
    .where(inArray(schema.works.id, ids));
  return new Set(rows.map((row) => row.id));
}

/** Adds a batch of counts for one day, in one statement. */
export async function addDailyCounts(
  db: Db,
  day: string,
  counts: Map<string, BookCounts>,
): Promise<number> {
  const known = await existingWorkIds(db, [...counts.keys()]);
  const rows = [...counts].filter(([id]) => known.has(id));
  if (rows.length === 0) return 0;
  await db
    .insert(schema.bookDailyStats)
    .values(
      rows.map(([workId, c]) => ({ workId, day, views: c.views, searchClicks: c.searchClicks })),
    )
    .onConflictDoUpdate({
      target: [schema.bookDailyStats.workId, schema.bookDailyStats.day],
      set: {
        views: sql`${schema.bookDailyStats.views} + excluded.views`,
        searchClicks: sql`${schema.bookDailyStats.searchClicks} + excluded.search_clicks`,
      },
    });
  return rows.length;
}

/** The pair key: smaller id first, so (A, B) and (B, A) count as the same pair. */
export function pairKey(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

/** Adds "opened together" counts. Keys are "a|b" with a < b. */
export async function addPairCounts(db: Db, pairs: Map<string, number>): Promise<number> {
  const ids = [...new Set([...pairs.keys()].flatMap((key) => key.split('|')))];
  const known = await existingWorkIds(db, ids);
  const rows = [...pairs]
    .map(([key, together]) => {
      const [workA = '', workB = ''] = key.split('|');
      return { workA, workB, together };
    })
    .filter((row) => known.has(row.workA) && known.has(row.workB) && row.workA < row.workB);
  if (rows.length === 0) return 0;
  await db
    .insert(schema.bookPairs)
    .values(rows)
    .onConflictDoUpdate({
      target: [schema.bookPairs.workA, schema.bookPairs.workB],
      set: {
        together: sql`${schema.bookPairs.together} + excluded.together`,
        updatedAt: new Date(),
      },
    });
  return rows.length;
}

/** Daily counts older than this many days are deleted: popularity is about recent reading. */
export async function pruneDailyCounts(db: Db, keepDays = 400): Promise<number> {
  const result = await db.execute(
    sql`delete from book_daily_stats where day < current_date - ${keepDays}::int`,
  );
  return result.rowCount ?? 0;
}
