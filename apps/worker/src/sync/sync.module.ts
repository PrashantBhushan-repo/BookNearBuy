import {
  CATALOG_JOB_OPTIONS,
  DEFAULT_JOB_OPTIONS,
  createDatabase,
  type Database,
  type WorkerEnv,
} from '@booknearbuy/server';
import { CATALOG_QUEUE, SYNC_QUEUE } from '@booknearbuy/shared';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Inject, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DATABASE } from '../catalog/catalog.tokens.js';
import { SyncProcessor, SyncScheduler } from './sync.processor.js';
import { SyncRunner } from './sync.runner.js';

/** Scheduled pulls from partners' feeds (N5). */
@Module({})
export class SyncModule implements OnApplicationShutdown {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  static forRoot(env: WorkerEnv): DynamicModule {
    return {
      module: SyncModule,
      imports: [
        BullModule.registerQueue(
          { name: SYNC_QUEUE, defaultJobOptions: DEFAULT_JOB_OPTIONS },
          // New ISBNs from feeds are looked up through the catalogue queue.
          { name: CATALOG_QUEUE, defaultJobOptions: CATALOG_JOB_OPTIONS },
        ),
      ],
      providers: [
        { provide: DATABASE, useFactory: () => createDatabase(env.DATABASE_URL) },
        {
          provide: SyncRunner,
          inject: [DATABASE, getQueueToken(CATALOG_QUEUE)],
          useFactory: (database: Database, catalogQueue: Queue) =>
            new SyncRunner(database, catalogQueue, {
              userAgent: env.CATALOG_USER_AGENT,
              // Mock partners run on this machine in development; never allowed in production.
              allowPrivate: env.NODE_ENV !== 'production',
            }),
        },
        SyncScheduler,
        SyncProcessor,
      ],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.database.close();
  }
}
