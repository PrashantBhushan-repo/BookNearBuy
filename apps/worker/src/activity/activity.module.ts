import { DEFAULT_JOB_OPTIONS, type WorkerEnv } from '@booknearbuy/server';
import { ACTIVITY_QUEUE } from '@booknearbuy/shared';
import { BullModule } from '@nestjs/bullmq';
import { Module, type DynamicModule } from '@nestjs/common';
import { WORKER_ENV } from '../worker-env.js';
import { ActivityProcessor, ActivityScheduler } from './activity.processor.js';

@Module({})
export class ActivityModule {
  static forRoot(env: WorkerEnv): DynamicModule {
    return {
      module: ActivityModule,
      imports: [
        BullModule.registerQueue({
          name: ACTIVITY_QUEUE,
          // Runs every 10 seconds: keep a short history, and failed runs for the dead-letter view.
          defaultJobOptions: { ...DEFAULT_JOB_OPTIONS, removeOnComplete: { count: 20 } },
        }),
      ],
      providers: [{ provide: WORKER_ENV, useValue: env }, ActivityScheduler, ActivityProcessor],
    };
  }
}
