import { claimDueSyncs, type Database } from '@booknearbuy/server';
import { RUN_SYNC_JOB, SYNC_DUE_JOB, SYNC_QUEUE, runSyncJobSchema } from '@booknearbuy/shared';
import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { DATABASE } from '../catalog/catalog.tokens.js';
import { SyncRunner } from './sync.runner.js';

/** Schedules the "which feeds are due?" check once a minute; a restart updates, never doubles, it. */
@Injectable()
export class SyncScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(SYNC_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(SYNC_DUE_JOB, { every: 60_000 }, { name: SYNC_DUE_JOB });
  }
}

/** Two feeds at a time: partners are other people's servers, and we should not hurry them. */
@Processor(SYNC_QUEUE, { concurrency: 2 })
export class SyncProcessor extends WorkerHost {
  private readonly logger = new Logger(SyncProcessor.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(SyncRunner) private readonly runner: SyncRunner,
    @InjectQueue(SYNC_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name === SYNC_DUE_JOB) return this.queueDue();
    if (job.name === RUN_SYNC_JOB) return this.runner.run(runSyncJobSchema.parse(job.data).syncId);
    throw new Error(`Unknown sync job "${job.name}"`);
  }

  /** Claims due feeds (moving their next run forward) and queues one run each. */
  private async queueDue(): Promise<number> {
    const now = new Date();
    const ids = await claimDueSyncs(this.database.db, now);
    const minute = Math.floor(now.getTime() / 60_000);
    await this.queue.addBulk(
      ids.map((syncId) => ({
        name: RUN_SYNC_JOB,
        data: { syncId },
        opts: { jobId: `sync-${syncId}-${minute}` },
      })),
    );
    return ids.length;
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job | undefined, error: Error): Promise<void> {
    if (!job || job.name !== RUN_SYNC_JOB) return;
    this.logger.warn(`sync ${job.id ?? ''} failed (attempt ${job.attemptsMade}): ${error.message}`);
    if (job.attemptsMade >= (job.opts.attempts ?? 1)) {
      await this.runner.markFailed(runSyncJobSchema.parse(job.data).syncId, error.message);
    }
  }
}
