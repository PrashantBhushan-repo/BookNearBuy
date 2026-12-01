import { HEARTBEAT_JOB, heartbeatJobSchema, SYSTEM_QUEUE } from '@booknearbuy/shared';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

@Processor(SYSTEM_QUEUE)
export class SystemProcessor extends WorkerHost {
  private readonly logger = new Logger(SystemProcessor.name);

  async process(job: Job): Promise<void> {
    if (job.name !== HEARTBEAT_JOB) throw new Error(`Unknown system job "${job.name}"`);

    // Job data comes from Redis, so it is validated like any other external input.
    heartbeatJobSchema.parse(job.data);
    this.logger.log(`Heartbeat ${job.id ?? 'unknown'} processed`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.error(`Job ${job?.name ?? 'unknown'} failed: ${error.message}`);
  }
}
