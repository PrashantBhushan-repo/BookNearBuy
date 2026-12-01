import { createDatabase, createRedis, type ApiEnv, type Database } from '@booknearbuy/server';
import {
  Global,
  Inject,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Redis } from 'ioredis';

export const DATABASE = Symbol('DATABASE');
export const REDIS = Symbol('REDIS');

/** Owns the connections that every feature module shares, and closes them on shutdown. */
@Global()
@Module({})
export class InfrastructureModule implements OnApplicationShutdown {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  static forRoot(env: ApiEnv): DynamicModule {
    return {
      module: InfrastructureModule,
      providers: [
        { provide: DATABASE, useFactory: () => createDatabase(env.DATABASE_URL) },
        {
          provide: REDIS,
          // Fail a request quickly when Redis is away, instead of queueing commands.
          useFactory: () => createRedis(env.REDIS_URL, { maxRetriesPerRequest: 1 }),
        },
      ],
      exports: [DATABASE, REDIS],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    this.redis.disconnect();
    await this.database.close();
  }
}
