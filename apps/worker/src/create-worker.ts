import type { WorkerEnv } from '@booknearbuy/server';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.js';

/** A Nest application without an HTTP server: it only consumes queues. */
export async function createWorker(env: WorkerEnv): Promise<INestApplicationContext> {
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(env), {
    logger: env.LOG_LEVEL === 'silent' ? false : undefined,
  });
  // On Ctrl+C or a deploy, finish the active job before the process exits.
  app.enableShutdownHooks();
  return app;
}
