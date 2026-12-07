import type { WorkerEnv } from '@booknearbuy/server';
import { REBUILD_FEEDS_JOB, RECOMMENDATIONS_QUEUE } from '@booknearbuy/shared';
import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { z } from 'zod';
import { WORKER_ENV } from '../worker-env.js';

const rebuildResultSchema = z.object({
  build: z.string(),
  books: z.number().int(),
  lists: z.number().int(),
  seconds: z.number(),
});
type RebuildResult = z.infer<typeof rebuildResultSchema>;

/** Rebuilds the lists at start-up and then on a schedule; upsert keeps a single schedule. */
@Injectable()
export class FeedsScheduler implements OnApplicationBootstrap {
  constructor(
    @InjectQueue(RECOMMENDATIONS_QUEUE) private readonly queue: Queue,
    @Inject(WORKER_ENV) private readonly env: WorkerEnv,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      REBUILD_FEEDS_JOB,
      { every: this.env.FEEDS_REBUILD_MINUTES * 60_000, immediately: true },
      { name: REBUILD_FEEDS_JOB },
    );
  }
}

/**
 * Asks the ML service to recompute every recommendation list into Redis. The heavy work is in
 * Python; this job only triggers it, so it gets BullMQ's retries and failed-jobs view.
 */
@Processor(RECOMMENDATIONS_QUEUE, { concurrency: 1 })
export class FeedsProcessor extends WorkerHost {
  private readonly logger = new Logger(FeedsProcessor.name);

  constructor(@Inject(WORKER_ENV) private readonly env: WorkerEnv) {
    super();
  }

  async process(job: Job): Promise<RebuildResult> {
    if (job.name !== REBUILD_FEEDS_JOB) {
      throw new Error(`Unknown recommendations job "${job.name}"`);
    }
    const response = await fetch(`${this.env.ML_URL}/feeds/rebuild`, {
      method: 'POST',
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) throw new Error(`ML service answered ${response.status}`);
    return rebuildResultSchema.parse(await response.json());
  }

  @OnWorkerEvent('completed')
  onCompleted(_job: Job, result: RebuildResult): void {
    this.logger.log(
      `Recommendation lists rebuilt: ${result.lists} lists, ${result.books} books, ${result.seconds}s`,
    );
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.warn(`Rebuild failed (attempt ${job?.attemptsMade ?? 0}): ${error.message}`);
  }
}
