import type { WorkerEnv } from '@booknearbuy/server';
import { HEARTBEAT_JOB, SYSTEM_QUEUE, type HeartbeatJob } from '@booknearbuy/shared';
import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { WORKER_ENV } from '../worker-env.js';

@Injectable()
export class HeartbeatScheduler implements OnApplicationBootstrap {
  constructor(
    @InjectQueue(SYSTEM_QUEUE) private readonly queue: Queue<HeartbeatJob>,
    @Inject(WORKER_ENV) private readonly env: WorkerEnv,
  ) {}

  /** "Upsert" means restarting the worker updates the schedule instead of adding a second one. */
  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      HEARTBEAT_JOB,
      { every: this.env.HEARTBEAT_INTERVAL_MS },
      { name: HEARTBEAT_JOB, data: { source: 'scheduler' } },
    );
  }
}
