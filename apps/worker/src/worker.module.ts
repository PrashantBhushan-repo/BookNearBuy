import { DEFAULT_JOB_OPTIONS, queueTelemetry, type WorkerEnv } from '@booknearbuy/server';
import { SYSTEM_QUEUE } from '@booknearbuy/shared';
import { BullModule } from '@nestjs/bullmq';
import { Module, type DynamicModule } from '@nestjs/common';
import { ActivityModule } from './activity/activity.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { NotifyModule } from './notify/notify.module.js';
import { RecommendationsModule } from './recommendations/recommendations.module.js';
import { SyncModule } from './sync/sync.module.js';
import { HeartbeatScheduler } from './system/heartbeat.scheduler.js';
import { SystemProcessor } from './system/system.processor.js';
import { WORKER_ENV } from './worker-env.js';

@Module({})
export class WorkerModule {
  static forRoot(env: WorkerEnv): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        BullModule.forRoot({
          connection: { url: env.REDIS_URL },
          defaultJobOptions: DEFAULT_JOB_OPTIONS,
          // A job continues the trace of whatever queued it (N8).
          telemetry: queueTelemetry(),
        }),
        BullModule.registerQueue({ name: SYSTEM_QUEUE }),
        CatalogModule.forRoot(env),
        NotifyModule.forRoot(env),
        ActivityModule.forRoot(env),
        RecommendationsModule.forRoot(env),
        SyncModule.forRoot(env),
      ],
      providers: [{ provide: WORKER_ENV, useValue: env }, HeartbeatScheduler, SystemProcessor],
    };
  }
}
