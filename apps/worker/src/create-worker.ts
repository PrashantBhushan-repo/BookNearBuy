import { createLogger, PinoNestLogger, type WorkerEnv } from '@booknearbuy/server';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.js';

/** A Nest application without an HTTP server: it only consumes queues. */
export async function createWorker(env: WorkerEnv): Promise<INestApplicationContext> {
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(env), {
    // The same JSON log lines as the API (N8), with the trace id of the job being processed.
    logger:
      env.LOG_LEVEL === 'silent'
        ? false
        : new PinoNestLogger(createLogger('booknearbuy-worker', env)),
  });
  // On Ctrl+C or a deploy, finish the active job before the process exits.
  app.enableShutdownHooks();
  return app;
}
