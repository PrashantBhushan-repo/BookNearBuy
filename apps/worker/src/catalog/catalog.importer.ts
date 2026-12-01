import {
  addJobsToImportRun,
  addToImportRun,
  deleteWorkBySource,
  findCover,
  markCoverStored,
  markCoverUnavailable,
  upsertBook,
  type Database,
  type NormalizedBook,
  type ObjectStorage,
} from '@booknearbuy/server';
import {
  CATALOG_QUEUE,
  COVERS_QUEUE,
  ENRICH_ISBN_JOB,
  FETCH_COVER_JOB,
  type EnrichIsbnJob,
  type FetchCoverJob,
  type ImportCsvJob,
  type ReprocessRawJob,
  type SeedPageJob,
} from '@booknearbuy/shared';
import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { coverKey, processCover } from './cover-image.js';
import { readCsv } from './csv-rows.js';
import { DATABASE, OPEN_LIBRARY_CLIENT, COVERS_CLIENT, STORAGE } from './catalog.tokens.js';
import { mapIsbnRecord, mapSearchDoc, OPEN_LIBRARY } from './open-library.mapper.js';
import {
  searchResponseSchema,
  type OpenLibraryClient,
  type SearchDoc,
} from './open-library.client.js';

export interface ImportSummary {
  seen: number;
  added: number;
  updated: number;
  skipped: number;
  failed: number;
}

const empty = (): ImportSummary => ({ seen: 0, added: 0, updated: 0, skipped: 0, failed: 0 });

const slugOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** The work behind every catalogue job. Processors only route jobs here and report failures. */
@Injectable()
export class CatalogImporter {
  private readonly logger = new Logger(CatalogImporter.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(OPEN_LIBRARY_CLIENT) private readonly openLibrary: OpenLibraryClient,
    @Inject(COVERS_CLIENT) private readonly coversClient: OpenLibraryClient,
    @InjectQueue(CATALOG_QUEUE) private readonly catalogQueue: Queue,
    @InjectQueue(COVERS_QUEUE) private readonly coversQueue: Queue<FetchCoverJob>,
  ) {}

  /** One page of Open Library search results. */
  async seedPage(job: SeedPageJob): Promise<ImportSummary> {
    const { raw, parsed } = await this.openLibrary.search(job.query, job.page, job.sort);
    // Keep the raw answer, so the mapping can be improved and re-run without asking again.
    const rawKey = `raw/open-library/search/${job.runId}/${slugOf(job.query)}-p${job.page}.json`;
    await this.storage.put(rawKey, JSON.stringify(raw), 'application/json');

    const summary = await this.applySearchDocs(parsed.docs, rawKey);
    await addToImportRun(this.database.db, job.runId, { ...summary, jobsDone: 1 });
    return summary;
  }

  /**
   * Re-reads a saved search answer with today's rules, without asking Open Library again.
   * Used when a rule improves, e.g. to remove books a new rule says are not for children.
   */
  async reprocessRaw(job: ReprocessRawJob): Promise<ImportSummary> {
    const file = await this.storage.get(job.rawKey);
    if (!file) throw new Error(`Raw answer ${job.rawKey} is missing from storage`);
    const parsed = searchResponseSchema.parse(JSON.parse(file.body.toString('utf8')));
    const summary = await this.applySearchDocs(parsed.docs, job.rawKey);
    await addToImportRun(this.database.db, job.runId, { ...summary, jobsDone: 1 });
    return summary;
  }

  /** Saves the books that qualify; removes any we stored before that no longer do. */
  private async applySearchDocs(docs: SearchDoc[], rawKey: string): Promise<ImportSummary> {
    const summary = empty();
    for (const doc of docs) {
      summary.seen++;
      const result = mapSearchDoc(doc, {
        coverUrl: (id) => this.coversClient.coverUrl(id),
        rawKey,
      });
      if (result.ok) {
        await this.save(result.book, summary);
        continue;
      }
      summary.skipped++;
      // Only a reason about the book itself removes it. "No ISBN" and "language" depend on
      // which edition Open Library picked for this query, so the same book can pass elsewhere.
      if (result.reason !== 'not-for-children') continue;
      if (await deleteWorkBySource(this.database.db, OPEN_LIBRARY, doc.key)) {
        this.logger.log(`Removed ${doc.key} "${doc.title ?? ''}": ${result.reason}`);
      }
    }
    return summary;
  }

  /** A CSV file someone uploaded. Rows with only an ISBN become lookup jobs. */
  async importCsv(job: ImportCsvJob): Promise<ImportSummary> {
    const file = await this.storage.get(job.objectKey);
    if (!file) throw new Error(`CSV file ${job.objectKey} is missing from storage`);

    const summary = empty();
    const lookups: EnrichIsbnJob[] = [];
    for (const row of readCsv(file.body.toString('utf8'))) {
      summary.seen++;
      if (row.type === 'book') await this.save(row.book, summary);
      else if (row.type === 'isbn') lookups.push({ runId: job.runId, isbn13: row.isbn13 });
      else if (row.type === 'skip') summary.skipped++;
      else {
        summary.failed++;
        this.logger.warn(`CSV ${job.objectKey} line ${row.line}: ${row.reason}`);
      }
    }

    if (lookups.length) {
      // Count the lookups first, so the run cannot be marked done before they finish.
      await addJobsToImportRun(this.database.db, job.runId, lookups.length);
      await this.catalogQueue.addBulk(
        lookups.map((data) => ({
          name: ENRICH_ISBN_JOB,
          data,
          opts: { jobId: `isbn-${job.runId}-${data.isbn13}` },
        })),
      );
    }
    await addToImportRun(this.database.db, job.runId, { ...summary, jobsDone: 1 });
    return summary;
  }

  /** Looks one ISBN up on Open Library: edition, then its work, then author names. */
  async enrichIsbn(job: EnrichIsbnJob): Promise<ImportSummary> {
    const summary = { ...empty(), seen: 1 };
    const edition = await this.openLibrary.edition(job.isbn13);
    const workKey = edition?.parsed.works?.[0]?.key;
    if (!edition || !workKey) {
      summary.skipped++;
    } else {
      const work = await this.openLibrary.work(workKey);
      const authorKeys = (work.parsed.authors ?? [])
        .flatMap((a) => (a.author ? [a.author.key] : []))
        .slice(0, 3);
      const authors: string[] = [];
      for (const key of authorKeys) {
        const name = await this.openLibrary.authorName(key);
        if (name) authors.push(name);
      }
      const rawKey = `raw/open-library/isbn/${job.isbn13}.json`;
      await this.storage.put(
        rawKey,
        JSON.stringify({ edition: edition.raw, work: work.raw, authors }),
        'application/json',
      );
      const result = mapIsbnRecord(
        { isbn13: job.isbn13, edition: edition.parsed, work: work.parsed, authors },
        { coverUrl: (id) => this.coversClient.coverUrl(id), rawKey },
      );
      if (result.ok) await this.save(result.book, summary);
      else summary.skipped++;
    }
    if (job.runId) await addToImportRun(this.database.db, job.runId, { ...summary, jobsDone: 1 });
    return summary;
  }

  /** Copies one cover into our storage in three sizes. Never called at view time. */
  async fetchCover(job: FetchCoverJob): Promise<'stored' | 'missing'> {
    const cover = await findCover(this.database.db, job.coverId);
    if (!cover || cover.status === 'stored') return 'stored';

    const image = await this.coversClient.image(cover.sourceUrl);
    const processed = image ? await processCover(image) : null;
    if (!processed) {
      await markCoverUnavailable(this.database.db, cover.id, 'missing');
      return 'missing';
    }

    const prefix = `covers/${cover.editionId}`;
    for (const [size, file] of Object.entries(processed.files)) {
      await this.storage.put(
        coverKey(prefix, size as keyof typeof processed.files),
        file,
        'image/webp',
      );
    }
    await markCoverStored(this.database.db, cover.id, {
      storagePrefix: prefix,
      width: processed.width,
      height: processed.height,
      blurhash: processed.blurhash,
    });
    return 'stored';
  }

  /** Records a cover that failed every retry, so it is visible and not retried forever. */
  async markCoverFailed(coverId: string, reason: string): Promise<void> {
    await markCoverUnavailable(this.database.db, coverId, 'failed', reason);
  }

  /** A job that failed all its attempts still counts, so the run can finish. */
  async markJobFailed(runId: string | undefined): Promise<void> {
    if (runId) await addToImportRun(this.database.db, runId, { failed: 1, jobsDone: 1 });
  }

  private async save(book: NormalizedBook, summary: ImportSummary): Promise<void> {
    try {
      const result = await upsertBook(this.database.db, book);
      if (result.added) summary.added++;
      else summary.updated++;
      if (result.pendingCoverIds.length) {
        await this.coversQueue.addBulk(
          result.pendingCoverIds.map((coverId) => ({
            name: FETCH_COVER_JOB,
            data: { coverId },
            // The job id makes queueing the same cover twice a no-op.
            opts: { jobId: `cover-${coverId}` },
          })),
        );
      }
    } catch (error) {
      summary.failed++;
      this.logger.warn(
        `Could not save ${book.source}:${book.sourceRef}: ${(error as Error).message}`,
      );
    }
  }
}
