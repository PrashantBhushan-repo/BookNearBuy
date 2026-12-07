import { DEFAULT_JOB_OPTIONS, type WorkerEnv } from '@booknearbuy/server';
import { NOTIFY_QUEUE } from '@booknearbuy/shared';
import { BullModule } from '@nestjs/bullmq';
import { Module, type DynamicModule } from '@nestjs/common';
import { createSmtpMailer, MAILER, type Mailer } from './mailer.js';
import { NotifyProcessor } from './notify.processor.js';

@Module({})
export class NotifyModule {
  /** `mailer` lets tests capture emails instead of sending them. */
  static forRoot(env: WorkerEnv, mailer?: Mailer): DynamicModule {
    return {
      module: NotifyModule,
      imports: [
        BullModule.registerQueue({ name: NOTIFY_QUEUE, defaultJobOptions: DEFAULT_JOB_OPTIONS }),
      ],
      providers: [
        { provide: MAILER, useFactory: () => mailer ?? createSmtpMailer(env) },
        NotifyProcessor,
      ],
    };
  }
}
