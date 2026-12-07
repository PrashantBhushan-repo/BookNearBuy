import { CATALOG_JOB_OPTIONS, DEFAULT_JOB_OPTIONS } from '@booknearbuy/server';
import {
  ACTIVITY_QUEUE,
  CATALOG_QUEUE,
  COVERS_QUEUE,
  NOTIFY_QUEUE,
  RECOMMENDATIONS_QUEUE,
  SYSTEM_QUEUE,
} from '@booknearbuy/shared';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AdminTokenGuard } from './admin-token.guard.js';
import { AdminController } from './admin.controller.js';

@Module({
  imports: [
    // Same options as the worker: retries and backoff travel with each job the API adds.
    BullModule.registerQueue(
      { name: CATALOG_QUEUE, defaultJobOptions: CATALOG_JOB_OPTIONS },
      { name: COVERS_QUEUE, defaultJobOptions: CATALOG_JOB_OPTIONS },
      { name: SYSTEM_QUEUE, defaultJobOptions: DEFAULT_JOB_OPTIONS },
      { name: NOTIFY_QUEUE, defaultJobOptions: DEFAULT_JOB_OPTIONS },
      { name: ACTIVITY_QUEUE, defaultJobOptions: DEFAULT_JOB_OPTIONS },
      { name: RECOMMENDATIONS_QUEUE, defaultJobOptions: DEFAULT_JOB_OPTIONS },
    ),
  ],
  controllers: [AdminController],
  providers: [AdminTokenGuard],
})
export class AdminModule {}
