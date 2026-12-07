import { DEFAULT_JOB_OPTIONS, type WorkerEnv } from '@booknearbuy/server';
import { ML_QUEUE } from '@booknearbuy/shared';
import { BullModule } from '@nestjs/bullmq';
import { Module, type DynamicModule } from '@nestjs/common';
import { WORKER_ENV } from '../worker-env.js';
import { MlProcessor, MlScheduler } from './ml.processor.js';

@Module({})
export class MlModule {
  static forRoot(env: WorkerEnv): DynamicModule {
    return {
      module: MlModule,
      imports: [
        BullModule.registerQueue({
          name: ML_QUEUE,
          // If the ML service is down, try again after 30 s, 1 min, 2 min, 4 min, then keep the
          // failed job for the dead-letter view. Yesterday's scores stay in place meanwhile.
          defaultJobOptions: {
            ...DEFAULT_JOB_OPTIONS,
            attempts: 5,
            backoff: { type: 'exponential', delay: 30_000 },
          },
        }),
      ],
      providers: [{ provide: WORKER_ENV, useValue: env }, MlScheduler, MlProcessor],
    };
  }
}
