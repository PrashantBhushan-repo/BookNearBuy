import { WEBHOOK_JOB_OPTIONS } from '@booknearbuy/server';
import { WEBHOOKS_QUEUE } from '@booknearbuy/shared';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { WebhooksController } from './webhooks.controller.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: WEBHOOKS_QUEUE, defaultJobOptions: WEBHOOK_JOB_OPTIONS }),
  ],
  controllers: [WebhooksController],
})
export class WebhooksModule {}
