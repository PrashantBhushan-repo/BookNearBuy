import type { WorkerEnv } from '@booknearbuy/server';
import { REBUILD_FEEDS_JOB, RECOMMENDATIONS_QUEUE, REFRESH_CONTENT_JOB } from '@booknearbuy/shared';
import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { z } from 'zod';
import { WORKER_ENV } from '../worker-env.js';

/**
 * The jobs on this queue only ask the ML service to do the heavy work in Python. Each one has
 * its own address, time limit and answer shape; the answer is checked like any outside input.
 */
const ML_CALLS = {
  [REBUILD_FEEDS_JOB]: {
    path: '/feeds/rebuild',
    timeoutMs: 120_000,
    answer: z.object({
      build: z.string(),
      books: z.number().int(),
      lists: z.number().int(),
      seconds: z.number(),
    }),
    describe: (r: { lists: number; books: number; seconds: number }) =>
      `Recommendation lists rebuilt: ${r.lists} lists, ${r.books} books, ${r.seconds}s`,
  },
  // The first run embeds every book (a few minutes on a laptop CPU); later runs only changes.
  [REFRESH_CONTENT_JOB]: {
    path: '/content/refresh',
    timeoutMs: 30 * 60_000,
    answer: z.object({
      books: z.number().int(),
      embedded: z.number().int(),
      similar_rows: z.number().int(),
      also_read_rows: z.number().int(),
      seconds: z.number(),
    }),
    describe: (r: { books: number; embedded: number; also_read_rows: number; seconds: number }) =>
      `Book lists refreshed: ${r.embedded} of ${r.books} books embedded, ` +
      `${r.also_read_rows} also-read rows, ${r.seconds}s`,
  },
} as const;
type MlJob = keyof typeof ML_CALLS;
const isMlJob = (name: string): name is MlJob => Object.hasOwn(ML_CALLS, name);

/** Schedules both jobs at start-up and then regularly; upsert keeps a single schedule each. */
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
    await this.queue.upsertJobScheduler(
      REFRESH_CONTENT_JOB,
      { every: this.env.CONTENT_REFRESH_HOURS * 3_600_000, immediately: true },
      { name: REFRESH_CONTENT_JOB },
    );
  }
}

/**
 * Runs one job at a time, so a long embedding refresh and a list rebuild never compete for the
 * ML service. Failures are retried with backoff and then kept in the failed-jobs view.
 */
@Processor(RECOMMENDATIONS_QUEUE, { concurrency: 1 })
export class FeedsProcessor extends WorkerHost {
  private readonly logger = new Logger(FeedsProcessor.name);

  constructor(@Inject(WORKER_ENV) private readonly env: WorkerEnv) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (!isMlJob(job.name)) throw new Error(`Unknown recommendations job "${job.name}"`);
    const call = ML_CALLS[job.name];
    const response = await fetch(`${this.env.ML_URL}${call.path}`, {
      method: 'POST',
      signal: AbortSignal.timeout(call.timeoutMs),
    });
    if (!response.ok) throw new Error(`ML service answered ${response.status}`);
    const result = call.answer.parse(await response.json());
    // Typed per job above; TypeScript cannot follow the pairing through the union.
    this.logger.log((call.describe as (r: typeof result) => string)(result));
    return result;
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.warn(
      `${job?.name ?? 'Job'} failed (attempt ${job?.attemptsMade ?? 0}): ${error.message}`,
    );
  }
}
