import type { WorkerEnv } from '@booknearbuy/server';
import { ML_QUEUE, POPULARITY_JOB } from '@booknearbuy/shared';
import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { z } from 'zod';
import { WORKER_ENV } from '../worker-env.js';

/** A full recompute takes seconds; anything past this means the ML service is stuck. */
const ML_TIMEOUT_MS = 5 * 60_000;

const popularityRunSchema = z.object({
  rows: z.number().int().nonnegative(),
  model_version: z.string(),
  prior_mean: z.number(),
  prior_weight: z.number(),
  took_ms: z.number().int().nonnegative(),
});
export type PopularityRun = z.infer<typeof popularityRunSchema>;

/** Calls one ML batch endpoint. Any failure throws, so BullMQ retries it with backoff. */
export async function runMlJob(baseUrl: string, path: string): Promise<PopularityRun> {
  const response = await fetch(new URL(path, baseUrl), {
    method: 'POST',
    signal: AbortSignal.timeout(ML_TIMEOUT_MS),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`ML service answered ${response.status} for ${path}: ${detail}`);
  }
  return popularityRunSchema.parse(await response.json());
}

/** Schedules the popularity job once; restarting the worker updates, never duplicates, it. */
@Injectable()
export class MlScheduler implements OnApplicationBootstrap {
  constructor(
    @InjectQueue(ML_QUEUE) private readonly queue: Queue,
    @Inject(WORKER_ENV) private readonly env: WorkerEnv,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      POPULARITY_JOB,
      { every: this.env.POPULARITY_EVERY_MS },
      { name: POPULARITY_JOB },
    );
  }
}

/** One at a time: two recomputes would only replace each other's scores. */
@Processor(ML_QUEUE, { concurrency: 1 })
export class MlProcessor extends WorkerHost {
  private readonly logger = new Logger(MlProcessor.name);

  constructor(@Inject(WORKER_ENV) private readonly env: WorkerEnv) {
    super();
  }

  async process(job: Job): Promise<PopularityRun> {
    if (job.name === POPULARITY_JOB) return runMlJob(this.env.ML_URL, '/jobs/popularity');
    throw new Error(`Unknown ML job "${job.name}"`);
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job, result: PopularityRun): void {
    this.logger.log(`${job.name}: ${result.rows} books scored in ${result.took_ms} ms`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.error(`${job?.name ?? 'ML job'} failed: ${error.message}`);
  }
}
