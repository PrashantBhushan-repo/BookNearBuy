import type { ApiEnv } from '@booknearbuy/server';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';

/** Builds the application without listening, so tests and `main.ts` configure it identically. */
export async function createApp(env: ApiEnv): Promise<NestFastifyApplication> {
  const quiet = env.LOG_LEVEL === 'silent';
  const adapter = new FastifyAdapter({ logger: quiet ? false : { level: env.LOG_LEVEL } });

  const app = await NestFactory.create<NestFastifyApplication>(AppModule.forRoot(env), adapter, {
    logger: quiet ? false : undefined,
  });
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
  return app;
}
