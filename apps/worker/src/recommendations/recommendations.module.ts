import { DEFAULT_JOB_OPTIONS, type WorkerEnv } from '@booknearbuy/server';
import { RECOMMENDATIONS_QUEUE } from '@booknearbuy/shared';
import { BullModule } from '@nestjs/bullmq';
import { Module, type DynamicModule } from '@nestjs/common';
import { WORKER_ENV } from '../worker-env.js';
import { FeedsProcessor, FeedsScheduler } from './feeds.processor.js';

@Module({})
export class RecommendationsModule {
  static forRoot(env: WorkerEnv): DynamicModule {
    return {
      module: RecommendationsModule,
      imports: [
        BullModule.registerQueue({
          name: RECOMMENDATIONS_QUEUE,
          // The ML service may still be starting: retry a few times, a minute apart at first.
          defaultJobOptions: {
            ...DEFAULT_JOB_OPTIONS,
            attempts: 4,
            backoff: { type: 'exponential', delay: 60_000 },
          },
        }),
      ],
      providers: [{ provide: WORKER_ENV, useValue: env }, FeedsScheduler, FeedsProcessor],
    };
  }
}
