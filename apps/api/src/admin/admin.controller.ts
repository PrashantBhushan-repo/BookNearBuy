import { randomUUID } from 'node:crypto';
import {
  createImportRun,
  getImportRun,
  listImportRuns,
  listRawKeys,
  planSeed,
  type Database,
  type ObjectStorage,
} from '@booknearbuy/server';
import {
  ACTIVITY_QUEUE,
  ALL_QUEUES,
  CATALOG_QUEUE,
  COVERS_QUEUE,
  ENRICH_ISBN_JOB,
  enrichIsbnsRequestSchema,
  IMPORT_CSV_JOB,
  IMPORT_PINCODES_JOB,
  IMPORT_PLACES_JOB,
  NOTIFY_QUEUE,
  RECOMMENDATIONS_QUEUE,
  REPROCESS_RAW_JOB,
  SEED_PAGE_JOB,
  startSeedRequestSchema,
  SYSTEM_QUEUE,
  SYNC_QUEUE,
  WEBHOOKS_QUEUE,
  toIsbn13,
  type FailedJob,
  type ImportRun,
} from '@booknearbuy/shared';
import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { z } from 'zod';
import { validate } from '../common/validate.js';
import { DATABASE, STORAGE } from '../infrastructure/infrastructure.module.js';
import { AdminTokenGuard } from './admin-token.guard.js';

const queueNameSchema = z.enum(ALL_QUEUES);
const csvLabelSchema = z.string().trim().min(1).max(120).default('CSV import');
const placesSourceSchema = z
  .string()
  .regex(/^[a-z0-9-]{1,40}$/)
  .default('osm');

/**
 * Starting and watching background work. Every route only records a run and queues jobs, then
 * answers 202 Accepted at once: the worker does the slow part.
 */
@Controller('admin')
@UseGuards(AdminTokenGuard)
export class AdminController {
  private readonly queues: Record<(typeof ALL_QUEUES)[number], Queue>;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @InjectQueue(CATALOG_QUEUE) private readonly catalogQueue: Queue,
    @InjectQueue(COVERS_QUEUE) coversQueue: Queue,
    @InjectQueue(SYSTEM_QUEUE) systemQueue: Queue,
    @InjectQueue(NOTIFY_QUEUE) notifyQueue: Queue,
    @InjectQueue(ACTIVITY_QUEUE) activityQueue: Queue,
    @InjectQueue(RECOMMENDATIONS_QUEUE) recommendationsQueue: Queue,
    @InjectQueue(WEBHOOKS_QUEUE) webhooksQueue: Queue,
    @InjectQueue(SYNC_QUEUE) syncQueue: Queue,
  ) {
    this.queues = {
      [CATALOG_QUEUE]: catalogQueue,
      [COVERS_QUEUE]: coversQueue,
      [SYSTEM_QUEUE]: systemQueue,
      [NOTIFY_QUEUE]: notifyQueue,
      [ACTIVITY_QUEUE]: activityQueue,
      [RECOMMENDATIONS_QUEUE]: recommendationsQueue,
      [WEBHOOKS_QUEUE]: webhooksQueue,
      [SYNC_QUEUE]: syncQueue,
    };
  }

  /** Seeds children's books from Open Library: one job per search page. */
  @Post('catalog/seed')
  @HttpCode(HttpStatus.ACCEPTED)
  async seed(@Body() body: unknown): Promise<ImportRun> {
    const { target } = validate(startSeedRequestSchema, body ?? {});
    const pages = planSeed(target);
    const run = await createImportRun(this.database.db, {
      kind: 'seed',
      label: `Children's books from Open Library, about ${target.toLocaleString('en-IN')}`,
      jobsTotal: pages.length,
      params: { target },
    });
    await this.catalogQueue.addBulk(
      pages.map((page, i) => ({
        name: SEED_PAGE_JOB,
        data: { runId: run.id, ...page },
        opts: { jobId: `seed-${run.id}-${i}` },
      })),
    );
    return run;
  }

  /**
   * Re-applies today's rules to every saved Open Library answer, without new requests. Run it
   * after improving a rule (reading age, language, mature topics); books that no longer
   * qualify are removed.
   */
  @Post('catalog/reprocess')
  @HttpCode(HttpStatus.ACCEPTED)
  async reprocess(): Promise<ImportRun> {
    const rawKeys = await listRawKeys(this.database.db, 'raw/open-library/search/');
    const run = await createImportRun(this.database.db, {
      kind: 'reprocess',
      label: `Re-check ${rawKeys.length} saved Open Library pages with current rules`,
      jobsTotal: rawKeys.length,
    });
    await this.catalogQueue.addBulk(
      rawKeys.map((rawKey, i) => ({
        name: REPROCESS_RAW_JOB,
        data: { runId: run.id, rawKey },
        opts: { jobId: `reprocess-${run.id}-${i}` },
      })),
    );
    return run;
  }

  /** Upload a catalogue CSV as the request body (Content-Type: text/csv). */
  @Post('catalog/csv')
  @HttpCode(HttpStatus.ACCEPTED)
  async csv(@Body() body: unknown, @Query('label') label: unknown): Promise<ImportRun> {
    if (typeof body !== 'string' || !body.trim()) {
      throw new BadRequestException('Send the CSV file as the body, with Content-Type: text/csv');
    }
    // The file goes to storage first; the job only carries its key, never the file itself.
    const objectKey = `imports/${new Date().toISOString().slice(0, 10)}/${randomUUID()}.csv`;
    await this.storage.put(objectKey, body, 'text/csv; charset=utf-8');
    const run = await createImportRun(this.database.db, {
      kind: 'csv',
      label: validate(csvLabelSchema, label),
      jobsTotal: 1,
      params: { objectKey },
    });
    await this.catalogQueue.add(
      IMPORT_CSV_JOB,
      { runId: run.id, objectKey },
      { jobId: `csv-${run.id}` },
    );
    return run;
  }

  /**
   * Places (N1): one JSON place per line (Content-Type: application/x-ndjson), as written by
   * `pnpm places:prepare`. Places of this source that the file no longer has are hidden.
   */
  @Post('places')
  @HttpCode(HttpStatus.ACCEPTED)
  async places(@Body() body: unknown, @Query('source') source: unknown): Promise<ImportRun> {
    const from = validate(placesSourceSchema, source);
    const objectKey = await this.storeImportFile(body, 'ndjson', 'application/x-ndjson');
    const run = await createImportRun(this.database.db, {
      kind: 'places',
      label: `Places from ${from}`,
      jobsTotal: 1,
      params: { objectKey, source: from },
    });
    await this.catalogQueue.add(
      IMPORT_PLACES_JOB,
      { runId: run.id, objectKey, source: from },
      { jobId: `places-${run.id}` },
    );
    return run;
  }

  /** PIN codes, tab-separated (Content-Type: text/tab-separated-values). */
  @Post('places/pincodes')
  @HttpCode(HttpStatus.ACCEPTED)
  async pincodes(@Body() body: unknown): Promise<ImportRun> {
    const objectKey = await this.storeImportFile(body, 'tsv', 'text/tab-separated-values');
    const run = await createImportRun(this.database.db, {
      kind: 'pincodes',
      label: 'PIN codes (GeoNames)',
      jobsTotal: 1,
      params: { objectKey },
    });
    await this.catalogQueue.add(
      IMPORT_PINCODES_JOB,
      { runId: run.id, objectKey },
      { jobId: `pincodes-${run.id}` },
    );
    return run;
  }

  /** The file goes to storage first; the job only carries its key, never the file itself. */
  private async storeImportFile(body: unknown, extension: string, type: string): Promise<string> {
    if (typeof body !== 'string' || !body.trim()) {
      throw new BadRequestException(`Send the file as the body, with Content-Type: ${type}`);
    }
    const objectKey = `imports/${new Date().toISOString().slice(0, 10)}/${randomUUID()}.${extension}`;
    await this.storage.put(objectKey, body, `${type}; charset=utf-8`);
    return objectKey;
  }

  /** Look up a list of ISBNs on Open Library. Invalid ones are reported, not queued. */
  @Post('catalog/isbns')
  @HttpCode(HttpStatus.ACCEPTED)
  async isbns(@Body() body: unknown): Promise<{ run: ImportRun | null; invalid: string[] }> {
    const { isbns } = validate(enrichIsbnsRequestSchema, body);
    const valid = [...new Set(isbns.map(toIsbn13).filter((i): i is string => i !== null))];
    const invalid = isbns.filter((raw) => toIsbn13(raw) === null);
    if (!valid.length) return { run: null, invalid };

    const run = await createImportRun(this.database.db, {
      kind: 'isbn',
      label: `ISBN lookup (${valid.length})`,
      jobsTotal: valid.length,
    });
    await this.catalogQueue.addBulk(
      valid.map((isbn13) => ({
        name: ENRICH_ISBN_JOB,
        data: { runId: run.id, isbn13 },
        opts: { jobId: `isbn-${run.id}-${isbn13}` },
      })),
    );
    return { run, invalid };
  }

  @Get('catalog/imports')
  async imports(): Promise<{ runs: ImportRun[] }> {
    return { runs: await listImportRuns(this.database.db) };
  }

  @Get('catalog/imports/:id')
  async importRun(@Param('id') id: string): Promise<ImportRun> {
    const run = await getImportRun(this.database.db, validate(z.uuid(), id));
    if (!run) throw new NotFoundException('No import with this id');
    return run;
  }

  /** The dead-letter view: jobs that failed every attempt, newest first. */
  @Get('queues/:name/failed')
  async failed(@Param('name') name: string): Promise<{ jobs: FailedJob[] }> {
    const queue = this.queues[validate(queueNameSchema, name)];
    const jobs = await queue.getFailed(0, 49);
    return {
      jobs: jobs.map((job) => ({
        id: job.id ?? '',
        name: job.name,
        data: job.data as unknown,
        failedReason: job.failedReason,
        attemptsMade: job.attemptsMade,
        finishedOn: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
      })),
    };
  }

  /** Puts one failed job back in the queue, for example after fixing its cause. */
  @Post('queues/:name/failed/:jobId/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  async retry(
    @Param('name') name: string,
    @Param('jobId') jobId: string,
  ): Promise<{ retried: string }> {
    const queue = this.queues[validate(queueNameSchema, name)];
    const job = await queue.getJob(jobId);
    if (!job || !(await job.isFailed())) throw new NotFoundException('No failed job with this id');
    await job.retry();
    return { retried: jobId };
  }
}
