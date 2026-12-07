import { and, eq, isNull, like, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema.js';

type Db = NodePgDatabase<typeof schema>;

export type CoverRow = typeof schema.covers.$inferSelect;

export async function findCover(db: Db, coverId: string): Promise<CoverRow | null> {
  const [row] = await db.select().from(schema.covers).where(eq(schema.covers.id, coverId));
  return row ?? null;
}

export async function markCoverStored(
  db: Db,
  coverId: string,
  stored: { storagePrefix: string; width: number; height: number; blurhash: string },
): Promise<void> {
  await db
    .update(schema.covers)
    .set({ ...stored, status: 'stored', error: null, fetchedAt: new Date() })
    .where(eq(schema.covers.id, coverId));
}

/** "missing": the source has no usable image. "failed": every attempt to fetch it failed. */
export async function markCoverUnavailable(
  db: Db,
  coverId: string,
  status: 'missing' | 'failed',
  error?: string,
): Promise<void> {
  await db
    .update(schema.covers)
    .set({ status, error: error?.slice(0, 500) ?? null, fetchedAt: new Date() })
    .where(eq(schema.covers.id, coverId));
}

/** Announces more jobs for a run before queueing them, so it cannot finish too early. */
export async function addJobsToImportRun(db: Db, runId: string, jobs: number): Promise<void> {
  await db
    .update(schema.importRuns)
    .set({ jobsTotal: sql`${schema.importRuns.jobsTotal} + ${jobs}` })
    .where(eq(schema.importRuns.id, runId));
}

/**
 * Removes a book (its editions, covers and author links go with it). True if it existed.
 * A book an editor has reviewed is never removed by the rules: the editor's decision wins, and
 * a hidden book must stay in the table (hidden) so that a later import cannot bring it back.
 */
export async function deleteWorkBySource(
  db: Db,
  source: string,
  sourceRef: string,
): Promise<boolean> {
  const rows = await db
    .delete(schema.works)
    .where(
      and(
        eq(schema.works.source, source),
        eq(schema.works.sourceRef, sourceRef),
        isNull(schema.works.reviewedAt),
      ),
    )
    .returning({ id: schema.works.id });
  return rows.length > 0;
}

/** Every saved raw answer that books were built from, under a key prefix. */
export async function listRawKeys(db: Db, prefix: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ rawKey: schema.works.rawKey })
    .from(schema.works)
    .where(like(schema.works.rawKey, `${prefix}%`));
  return rows.flatMap((row) => (row.rawKey ? [row.rawKey] : []));
}
