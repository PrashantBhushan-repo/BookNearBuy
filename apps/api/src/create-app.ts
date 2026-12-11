import type { ApiEnv, ObjectStorage } from '@booknearbuy/server';
import fastifyCookie from '@fastify/cookie';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import { MetricsService } from './metrics/metrics.service.js';

/** Builds the application without listening, so tests and `main.ts` configure it identically. */
export async function createApp(
  env: ApiEnv,
  overrides: { storage?: ObjectStorage } = {},
): Promise<NestFastifyApplication> {
  const quiet = env.LOG_LEVEL === 'silent';
  const adapter = new FastifyAdapter({ logger: quiet ? false : { level: env.LOG_LEVEL } });

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.forRoot(env, overrides),
    adapter,
    {
      logger: quiet ? false : undefined,
    },
  );
  app.setGlobalPrefix('api/v1');
  // Reads the session cookie on requests and sets it on sign-in.
  await app.register(fastifyCookie);
  // Catalogue CSV uploads arrive as plain text (up to 10 MB); other bodies stay JSON.
  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser(
      'text/csv',
      { parseAs: 'string', bodyLimit: 10 * 1024 * 1024 },
      (_request, body, done) => done(null, body),
    );
  // Every response's time, labelled by route template (never the full URL) for Prometheus.
  const metrics = app.get(MetricsService);
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onResponse', async (request, reply) => {
      const route = request.routeOptions.url;
      if (route === '/api/v1/metrics') return;
      metrics.observeRequest(request.method, route, reply.statusCode, reply.elapsedTime / 1000);
    });
  app.enableShutdownHooks();
  return app;
}
