import { CATALOG_JOB_OPTIONS, DEFAULT_JOB_OPTIONS, WEBHOOK_JOB_OPTIONS } from '@booknearbuy/server';
import {
  ACTIVITY_QUEUE,
  CATALOG_QUEUE,
  COVERS_QUEUE,
  NOTIFY_QUEUE,
  RECOMMENDATIONS_QUEUE,
  SYSTEM_QUEUE,
  SYNC_QUEUE,
  WEBHOOKS_QUEUE,
} from '@booknearbuy/shared';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AdminTokenGuard } from './admin-token.guard.js';
import { AdminController } from './admin.controller.js';
import { EditorGuard } from './editor.guard.js';
import { ClaimsController } from './claims.controller.js';
import { SyncsController } from './syncs.controller.js';
import { EditorsController, ReviewController } from './review.controller.js';
import { SameSiteGuard } from '../auth/guards.js';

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
      { name: WEBHOOKS_QUEUE, defaultJobOptions: WEBHOOK_JOB_OPTIONS },
      { name: SYNC_QUEUE, defaultJobOptions: DEFAULT_JOB_OPTIONS },
    ),
  ],
  controllers: [
    AdminController,
    ReviewController,
    EditorsController,
    ClaimsController,
    SyncsController,
  ],
  providers: [AdminTokenGuard, EditorGuard, SameSiteGuard],
})
export class AdminModule {}
