import {
  createImportRun,
  editionIdsByIsbn,
  finishStockImport,
  getStockImport,
  markStockImportRunning,
  markUnlistedOutOfStock,
  upsertOffers,
  type Database,
  type ObjectStorage,
  type ResolvedOffer,
  type StockImportResult,
} from '@booknearbuy/server';
import {
  CATALOG_QUEUE,
  ENRICH_ISBN_JOB,
  type ImportStockJob,
  type StockImportProblem,
} from '@booknearbuy/shared';
import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DATABASE, STORAGE } from '../catalog/catalog.tokens.js';
import { StockFileError, parseStockFile, type StockRow } from './stock-file.js';

/** Offers saved per statement, so one file never builds one huge query. */
const BATCH = 500;

const emptyResult = (): StockImportResult => ({
  rowsTotal: 0,
  added: 0,
  updated: 0,
  waiting: 0,
  failed: 0,
  markedOut: 0,
  note: null,
  problems: [],
});

/**
 * A shop's stock file (N3), uploaded on the portal. Rows are saved through the same
 * `upsertOffers` as the portal form, with source `csv`, so a price that did not change keeps its
 * `source_updated_at` and only `last_verified_at` moves.
 */
@Injectable()
export class StockImporter {
  private readonly logger = new Logger(StockImporter.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @InjectQueue(CATALOG_QUEUE) private readonly catalogQueue: Queue,
  ) {}

  async importStock(job: ImportStockJob): Promise<StockImportResult> {
    const db = this.database.db;
    const upload = await getStockImport(db, job.importId);
    if (!upload) throw new Error(`No stock import ${job.importId}`);
    if (upload.status === 'done' || upload.status === 'failed') return emptyResult();
    await markStockImportRunning(db, upload.id);

    const started = new Date();
    let result: StockImportResult;
    try {
      const file = await this.storage.get(upload.objectKey);
      if (!file) throw new StockFileError('The uploaded file is missing. Please upload it again.');
      const parsed = await parseStockFile(file.body, upload.fileType);
      result = await this.save(upload.providerId, parsed.rows, started);
      result.rowsTotal = parsed.total;
      result.failed += parsed.failed;
      result.problems = [...parsed.problems, ...result.problems].sort((a, b) => a.row - b.row);
    } catch (error) {
      if (!(error instanceof StockFileError)) throw error;
      await finishStockImport(db, upload.id, { ...emptyResult(), note: error.message }, 'failed');
      return emptyResult();
    }

    result.note = await this.applyFullStock(upload.fullStock, upload.providerId, started, result);
    await finishStockImport(db, upload.id, result);
    this.logger.log(
      `stock ${upload.id}: ${result.added} added, ${result.updated} updated, ` +
        `${result.waiting} waiting, ${result.failed} failed, ${result.markedOut} marked out`,
    );
    return result;
  }

  /** After the last retry of a job that crashed: the shop sees it failed, not "running". */
  async markFailed(importId: string): Promise<void> {
    await finishStockImport(
      this.database.db,
      importId,
      { ...emptyResult(), note: 'Something went wrong on our side. Please upload the file again.' },
      'failed',
    );
  }

  /** Saves rows whose book we have; looks up the rest on Open Library. */
  private async save(providerId: string, rows: StockRow[], at: Date): Promise<StockImportResult> {
    const result = emptyResult();
    const editions = await editionIdsByIsbn(this.database.db, [
      ...new Set(rows.map((r) => r.isbn13)),
    ]);
    const known: ResolvedOffer[] = [];
    const unknown = new Map<string, StockRow[]>();
    for (const row of rows) {
      const editionId = editions.get(row.isbn13);
      if (editionId) known.push({ ...row, editionId });
      else unknown.set(row.isbn13, [...(unknown.get(row.isbn13) ?? []), row]);
    }

    for (let i = 0; i < known.length; i += BATCH) {
      const saved = await upsertOffers(
        this.database.db,
        providerId,
        known.slice(i, i + BATCH),
        'csv',
        at,
      );
      for (const offer of saved) {
        if (offer.created) result.added += 1;
        else result.updated += 1;
      }
    }

    const lookups = await this.lookUp([...unknown.keys()]);
    for (const [isbn13, isbnRows] of unknown) {
      const canWait = lookups.get(isbn13) ?? false;
      for (const row of isbnRows) {
        if (canWait) result.waiting += 1;
        else result.failed += 1;
        result.problems.push(this.unknownBook(row, canWait));
      }
    }
    return result;
  }

  private unknownBook(row: StockRow, canWait: boolean): StockImportProblem {
    return {
      row: row.row,
      isbn: row.isbn13,
      message: canWait
        ? 'New to BookNearBuy: we are looking this book up. Upload the file again in a few ' +
          'minutes to add it.'
        : 'Not in Open Library, or not a book for children aged 6 to 14, so it was not added.',
    };
  }

  /**
   * Queues one lookup per new ISBN, shared with the portal form (same job id). Answers, per ISBN,
   * whether a lookup is still to come; false when an earlier one already ran and found nothing.
   */
  private async lookUp(isbns: string[]): Promise<Map<string, boolean>> {
    const answer = new Map<string, boolean>();
    const toQueue: string[] = [];
    for (const isbn13 of isbns) {
      const existing = await this.catalogQueue.getJob(`portal-isbn-${isbn13}`);
      const state = existing ? await existing.getState() : null;
      const finished = state === 'completed' || state === 'failed';
      answer.set(isbn13, !finished);
      if (!existing) toQueue.push(isbn13);
    }
    if (!toQueue.length) return answer;
    const run = await createImportRun(this.database.db, {
      kind: 'isbn',
      label: `Stock file: ${toQueue.length} new ISBN${toQueue.length === 1 ? '' : 's'}`,
      jobsTotal: toQueue.length,
    });
    await this.catalogQueue.addBulk(
      toQueue.map((isbn13) => ({
        name: ENRICH_ISBN_JOB,
        data: { runId: run.id, isbn13 },
        opts: { jobId: `portal-isbn-${isbn13}` },
      })),
    );
    return answer;
  }

  /**
   * "This file is my full stock list": books not in the file are marked out of stock. Only when
   * every row was read, so one typo cannot empty a shelf.
   */
  private async applyFullStock(
    fullStock: boolean,
    providerId: string,
    started: Date,
    result: StockImportResult,
  ): Promise<string | null> {
    if (!fullStock) return null;
    if (result.failed > 0) {
      return (
        'Books missing from the file were left as they were, because some rows could not be ' +
        'read. Fix those rows and upload again to mark the rest out of stock.'
      );
    }
    result.markedOut = await markUnlistedOutOfStock(
      this.database.db,
      providerId,
      started,
      new Date(),
    );
    return null;
  }
}
