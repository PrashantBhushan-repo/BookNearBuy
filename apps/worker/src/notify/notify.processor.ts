import { NOTIFY_QUEUE, SEND_EMAIL_JOB, sendEmailJobSchema } from '@booknearbuy/shared';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { MAILER, type Mailer } from './mailer.js';

/**
 * Sends the emails the API queues. A mail server that is briefly down only delays an email:
 * the job is retried with backoff, and a job that fails every attempt stays in the failed list.
 */
@Processor(NOTIFY_QUEUE, { concurrency: 4 })
export class NotifyProcessor extends WorkerHost {
  private readonly logger = new Logger(NotifyProcessor.name);

  constructor(@Inject(MAILER) private readonly mailer: Mailer) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name !== SEND_EMAIL_JOB) throw new Error(`Unknown notify job "${job.name}"`);
    const email = sendEmailJobSchema.parse(job.data);
    await this.mailer.send(email);
    // Log the subject only: the address is personal data and the body holds a one-time link.
    this.logger.log(`Sent "${email.subject}"`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.error(
      `Email job ${job?.id ?? ''} failed (attempt ${job?.attemptsMade ?? 0}): ${error.message}`,
    );
  }
}
