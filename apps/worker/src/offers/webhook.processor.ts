import { PROCESS_WEBHOOK_JOB, WEBHOOKS_QUEUE, processWebhookJobSchema } from '@booknearbuy/shared';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { WebhookImporter } from './webhook.importer.js';

/**
 * Partner messages, a few at a time. Each one touches only its own place's offers, and the
 * upsert's "only if newer" rule keeps two messages for the same place safe in any order.
 */
@Processor(WEBHOOKS_QUEUE, { concurrency: 4 })
export class WebhookProcessor extends WorkerHost {
  private readonly logger = new Logger(WebhookProcessor.name);

  constructor(@Inject(WebhookImporter) private readonly importer: WebhookImporter) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== PROCESS_WEBHOOK_JOB) throw new Error(`Unknown webhook job "${job.name}"`);
    return this.importer.process(processWebhookJobSchema.parse(job.data));
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job | undefined, error: Error): Promise<void> {
    if (!job) return;
    this.logger.error(
      `webhook ${job.id ?? ''} failed (attempt ${job.attemptsMade}): ${error.message}`,
    );
    if (job.attemptsMade >= (job.opts.attempts ?? 1)) {
      await this.importer.markFailed(processWebhookJobSchema.parse(job.data).deliveryId);
    }
  }
}
