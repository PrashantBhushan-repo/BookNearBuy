import {
  STOCK_IMPORT_MAX_PROBLEMS,
  stockImportProblemSchema,
  type OfferSource,
  type StockFileType,
  type StockImport,
  type StockImportProblem,
} from '@booknearbuy/shared';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import type * as schema from '../db/schema.js';

type Db = NodePgDatabase<typeof schema>;

interface ImportRow extends Record<string, unknown> {
  id: string;
  provider_id: string;
  file_name: string;
  file_type: StockFileType;
  full_stock: boolean;
  status: StockImport['status'];
  rows_total: number;
  added: number;
  updated: number;
  waiting: number;
  failed: number;
  marked_out: number;
  note: string | null;
  problems: unknown;
  created_at: string | Date;
  finished_at: string | Date | null;
}

const problemsSchema = z.array(stockImportProblemSchema).catch([]);

const toImport = (row: ImportRow): StockImport => ({
  id: row.id,
  providerId: row.provider_id,
  fileName: row.file_name,
  fileType: row.file_type,
  fullStock: row.full_stock,
  status: row.status,
  rowsTotal: row.rows_total,
  added: row.added,
  updated: row.updated,
  waiting: row.waiting,
  failed: row.failed,
  markedOut: row.marked_out,
  note: row.note,
  problems: problemsSchema.parse(row.problems),
  createdAt: new Date(row.created_at).toISOString(),
  finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
});

const COLUMNS = sql`id, provider_id, file_name, file_type, full_stock, status, rows_total, added,
  updated, waiting, failed, marked_out, note, problems, created_at, finished_at`;

export async function createStockImport(
  db: Db,
  input: {
    providerId: string;
    accountId: string | null;
    fileName: string;
    fileType: StockFileType;
    objectKey: string;
    fullStock: boolean;
  },
): Promise<StockImport> {
  const result = await db.execute<ImportRow>(sql`
    insert into stock_imports (provider_id, account_id, file_name, file_type, object_key, full_stock)
    values (${input.providerId}, ${input.accountId}, ${input.fileName}, ${input.fileType},
      ${input.objectKey}, ${input.fullStock})
    returning ${COLUMNS}`);
  const row = result.rows[0];
  if (!row) throw new Error('The stock import was not saved');
  return toImport(row);
}

/** A place's latest uploads, newest first. */
export async function listStockImports(
  db: Db,
  providerId: string,
  limit = 10,
): Promise<StockImport[]> {
  const result = await db.execute<ImportRow>(sql`
    select ${COLUMNS} from stock_imports where provider_id = ${providerId}
    order by created_at desc limit ${limit}`);
  return result.rows.map(toImport);
}

/** One upload, with where its file is kept (for the worker). */
export async function getStockImport(
  db: Db,
  id: string,
): Promise<(StockImport & { objectKey: string }) | null> {
  const result = await db.execute<ImportRow & { object_key: string }>(sql`
    select ${COLUMNS}, object_key from stock_imports where id = ${id}`);
  const row = result.rows[0];
  return row ? { ...toImport(row), objectKey: row.object_key } : null;
}

export async function markStockImportRunning(db: Db, id: string): Promise<void> {
  await db.execute(sql`update stock_imports set status = 'running' where id = ${id}`);
}

export interface StockImportResult {
  rowsTotal: number;
  added: number;
  updated: number;
  waiting: number;
  failed: number;
  markedOut: number;
  note: string | null;
  problems: StockImportProblem[];
}

export async function finishStockImport(
  db: Db,
  id: string,
  result: StockImportResult,
  status: 'done' | 'failed' = 'done',
): Promise<void> {
  const problems = result.problems.slice(0, STOCK_IMPORT_MAX_PROBLEMS);
  await db.execute(sql`
    update stock_imports set status = ${status}, rows_total = ${result.rowsTotal},
      added = ${result.added}, updated = ${result.updated}, waiting = ${result.waiting},
      failed = ${result.failed}, marked_out = ${result.markedOut}, note = ${result.note},
      problems = ${JSON.stringify(problems)}::jsonb, finished_at = now()
    where id = ${id}`);
}

/** Editions for many ISBN-13s in one query. */
export async function editionIdsByIsbn(
  db: Db,
  isbns: readonly string[],
): Promise<Map<string, string>> {
  if (!isbns.length) return new Map();
  const result = await db.execute<{ id: string; isbn13: string }>(sql`
    select id, isbn13 from editions
    where isbn13 in (${sql.join(
      isbns.map((isbn) => sql`${isbn}`),
      sql`, `,
    )})`);
  return new Map(result.rows.map((r) => [r.isbn13, r.id]));
}

/**
 * For a full stock list: the place's offers the file did not mention (not confirmed since the
 * import began) are marked out of stock, not deleted. Their history stays, and listing the book
 * again brings it back.
 *
 * A sync (N5) passes `only: 'sync'`, so it never touches offers the place typed in itself.
 */
export async function markUnlistedOutOfStock(
  db: Db,
  providerId: string,
  importStarted: Date,
  at: Date,
  options: { as?: OfferSource; only?: OfferSource } = {},
): Promise<number> {
  const as = options.as ?? 'csv';
  const result = await db.execute(sql`
    update offers set in_stock = false, source = ${as},
      source_updated_at = ${at.toISOString()}::timestamptz,
      last_verified_at = ${at.toISOString()}::timestamptz, updated_at = now()
    where provider_id = ${providerId} and in_stock
      and last_verified_at < ${importStarted.toISOString()}::timestamptz
      ${options.only ? sql`and source = ${options.only}` : sql``}`);
  return result.rowCount ?? 0;
}
