import { checkDatabase, checkRedis, type Database } from '@booknearbuy/server';
import type { HealthResponse } from '@booknearbuy/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { DATABASE, REDIS } from '../infrastructure/infrastructure.module.js';

@Injectable()
export class HealthService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async check(): Promise<HealthResponse> {
    const [database, redis] = await Promise.all([
      checkDatabase(this.database.pool),
      checkRedis(this.redis),
    ]);

    return {
      status: database === 'ok' && redis === 'ok' ? 'ok' : 'degraded',
      checks: { database, redis },
      checkedAt: new Date().toISOString(),
    };
  }
}
