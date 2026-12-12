import {
  createDatabase,
  createRedis,
  pruneDailyCounts,
  pruneOutbound,
  type Database,
  type WorkerEnv,
} from '@booknearbuy/server';
import {
  ACTIVITY_QUEUE,
  AGGREGATE_ACTIVITY_JOB,
  FLUSH_EXPERIMENTS_JOB,
  FLUSH_OUTBOUND_JOB,
  PRUNE_ACTIVITY_JOB,
} from '@booknearbuy/shared';
import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { WORKER_ENV } from '../worker-env.js';
import { ActivityAggregator } from './aggregator.js';
import { flushExperiments } from './experiments.js';
import { flushOutbound } from './outbound.js';

/** Schedules the activity jobs once; restarting the worker updates, never duplicates, them. */
@Injectable()
export class ActivityScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(ACTIVITY_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      AGGREGATE_ACTIVITY_JOB,
      { every: 10_000 },
      { name: AGGREGATE_ACTIVITY_JOB },
    );
    await this.queue.upsertJobScheduler(
      PRUNE_ACTIVITY_JOB,
      { pattern: '30 3 * * *' },
      { name: PRUNE_ACTIVITY_JOB },
    );
    await this.queue.upsertJobScheduler(
      FLUSH_EXPERIMENTS_JOB,
      { every: 5 * 60_000 },
      { name: FLUSH_EXPERIMENTS_JOB },
    );
    // Families sent to each place (N7): the portal's numbers are at most this far behind.
    await this.queue.upsertJobScheduler(
      FLUSH_OUTBOUND_JOB,
      { every: 5 * 60_000 },
      { name: FLUSH_OUTBOUND_JOB },
    );
  }
}

/** One at a time, so two runs never count the same visit lists at once. */
@Processor(ACTIVITY_QUEUE, { concurrency: 1 })
export class ActivityProcessor extends WorkerHost implements OnApplicationShutdown {
  private readonly logger = new Logger(ActivityProcessor.name);
  private readonly redis: Redis;
  private readonly database: Database;
  private readonly aggregator: ActivityAggregator;

  constructor(@Inject(WORKER_ENV) env: WorkerEnv) {
    super();
    this.redis = createRedis(env.REDIS_URL);
    this.database = createDatabase(env.DATABASE_URL);
    this.aggregator = new ActivityAggregator(this.redis, this.database);
  }

  async process(job: Job): Promise<unknown> {
    if (job.name === AGGREGATE_ACTIVITY_JOB) return this.aggregator.run();
    if (job.name === FLUSH_EXPERIMENTS_JOB) return flushExperiments(this.redis, this.database);
    if (job.name === FLUSH_OUTBOUND_JOB) return flushOutbound(this.redis, this.database);
    if (job.name === PRUNE_ACTIVITY_JOB)
      return {
        deleted: await pruneDailyCounts(this.database.db),
        outbound: await pruneOutbound(this.database.db),
      };
    throw new Error(`Unknown activity job "${job.name}"`);
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job, result: { events?: number }): void {
    if (job.name !== AGGREGATE_ACTIVITY_JOB || result.events)
      this.logger.log(`${job.name}: ${JSON.stringify(result)}`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.error(`${job?.name ?? 'activity job'} failed: ${error.message}`);
  }

  async onApplicationShutdown(): Promise<void> {
    this.redis.disconnect();
    await this.database.close();
  }
}
