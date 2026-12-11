import {
  CATALOG_QUEUE,
  COVERS_QUEUE,
  ENRICH_ISBN_JOB,
  enrichIsbnJobSchema,
  FETCH_COVER_JOB,
  fetchCoverJobSchema,
  IMPORT_CSV_JOB,
  IMPORT_PINCODES_JOB,
  IMPORT_PLACES_JOB,
  IMPORT_STOCK_JOB,
  importCsvJobSchema,
  importPincodesJobSchema,
  importPlacesJobSchema,
  importStockJobSchema,
  REPROCESS_RAW_JOB,
  reprocessRawJobSchema,
  SEED_PAGE_JOB,
  seedPageJobSchema,
} from '@booknearbuy/shared';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { CatalogImporter } from './catalog.importer.js';
import { StockImporter } from '../offers/stock.importer.js';
import { PlacesImporter } from './places.importer.js';

/** True when BullMQ will not try this job again. */
const isFinalAttempt = (job: Job) => job.attemptsMade >= (job.opts.attempts ?? 1);

/**
 * Metadata jobs run one at a time: the Open Library client already spaces requests, and one
 * job at a time keeps the order predictable.
 */
@Processor(CATALOG_QUEUE, { concurrency: 1 })
export class CatalogProcessor extends WorkerHost {
  private readonly logger = new Logger(CatalogProcessor.name);

  constructor(
    @Inject(CatalogImporter) private readonly importer: CatalogImporter,
    @Inject(PlacesImporter) private readonly places: PlacesImporter,
    @Inject(StockImporter) private readonly stock: StockImporter,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    // Job data comes from Redis, so it is validated like any other outside input.
    switch (job.name) {
      case SEED_PAGE_JOB:
        return this.importer.seedPage(seedPageJobSchema.parse(job.data));
      case IMPORT_CSV_JOB:
        return this.importer.importCsv(importCsvJobSchema.parse(job.data));
      case REPROCESS_RAW_JOB:
        return this.importer.reprocessRaw(reprocessRawJobSchema.parse(job.data));
      case ENRICH_ISBN_JOB:
        return this.importer.enrichIsbn(enrichIsbnJobSchema.parse(job.data));
      case IMPORT_PLACES_JOB:
        return this.places.importPlaces(importPlacesJobSchema.parse(job.data));
      case IMPORT_PINCODES_JOB:
        return this.places.importPincodes(importPincodesJobSchema.parse(job.data));
      case IMPORT_STOCK_JOB:
        return this.stock.importStock(importStockJobSchema.parse(job.data));
      default:
        throw new Error(`Unknown catalog job "${job.name}"`);
    }
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job, result: unknown): void {
    this.logger.log(`${job.name} ${job.id ?? ''} done ${JSON.stringify(result)}`);
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job | undefined, error: Error): Promise<void> {
    if (!job) return;
    this.logger.error(
      `${job.name} ${job.id ?? ''} failed (attempt ${job.attemptsMade}): ${error.message}`,
    );
    if (isFinalAttempt(job)) {
      if (job.name === IMPORT_STOCK_JOB) {
        await this.stock.markFailed(importStockJobSchema.parse(job.data).importId);
        return;
      }
      const runId = (job.data as { runId?: string }).runId;
      await this.importer.markJobFailed(runId);
    }
  }
}

/** Covers come from a different host, so they download in parallel with metadata jobs. */
@Processor(COVERS_QUEUE, { concurrency: 2 })
export class CoversProcessor extends WorkerHost {
  private readonly logger = new Logger(CoversProcessor.name);

  constructor(@Inject(CatalogImporter) private readonly importer: CatalogImporter) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== FETCH_COVER_JOB) throw new Error(`Unknown cover job "${job.name}"`);
    return this.importer.fetchCover(fetchCoverJobSchema.parse(job.data));
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job | undefined, error: Error): Promise<void> {
    if (!job) return;
    this.logger.warn(
      `cover ${job.id ?? ''} failed (attempt ${job.attemptsMade}): ${error.message}`,
    );
    if (isFinalAttempt(job)) {
      await this.importer.markCoverFailed(
        fetchCoverJobSchema.parse(job.data).coverId,
        error.message,
      );
    }
  }
}
