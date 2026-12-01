import {
  createDatabase,
  createRedis,
  createS3Storage,
  type ApiEnv,
  type Database,
  type ObjectStorage,
} from '@booknearbuy/server';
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
export const STORAGE = Symbol('STORAGE');
export const API_ENV = Symbol('API_ENV');

/** Owns the connections that every feature module shares, and closes them on shutdown. */
@Global()
@Module({})
export class InfrastructureModule implements OnApplicationShutdown {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** `storage` lets tests use in-memory storage instead of S3. */
  static forRoot(env: ApiEnv, overrides: { storage?: ObjectStorage } = {}): DynamicModule {
    return {
      module: InfrastructureModule,
      providers: [
        { provide: DATABASE, useFactory: () => createDatabase(env.DATABASE_URL) },
        { provide: STORAGE, useFactory: () => overrides.storage ?? createS3Storage(env) },
        { provide: API_ENV, useValue: env },
        {
          provide: REDIS,
          // Fail a request quickly when Redis is away, instead of queueing commands.
          useFactory: () => createRedis(env.REDIS_URL, { maxRetriesPerRequest: 1 }),
        },
      ],
      exports: [DATABASE, REDIS, STORAGE, API_ENV],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    this.redis.disconnect();
    await this.database.close();
  }
}
