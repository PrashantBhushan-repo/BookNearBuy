import { DEFAULT_JOB_OPTIONS } from '@booknearbuy/server';
import { ALL_QUEUES } from '@booknearbuy/shared';
import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { MetricsController } from './metrics.controller.js';
import { MetricsService } from './metrics.service.js';

/** Global, so any service can record a number without importing this module. */
@Global()
@Module({
  imports: [
    // Read-only use: the counts of every queue. Same options as everywhere else.
    BullModule.registerQueue(
      ...ALL_QUEUES.map((name) => ({ name, defaultJobOptions: DEFAULT_JOB_OPTIONS })),
    ),
  ],
  controllers: [MetricsController],
  providers: [MetricsService],
  exports: [MetricsService],
})
export class MetricsModule {}
