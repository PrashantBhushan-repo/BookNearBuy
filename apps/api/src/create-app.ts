import { DEV_WEBHOOK_SIGNING_KEY, type ApiEnv, type ObjectStorage } from '@booknearbuy/server';
import { STOCK_FILE_CONTENT_TYPES } from '@booknearbuy/shared';
import fastifyCookie from '@fastify/cookie';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import { MetricsService } from './metrics/metrics.service.js';

/** Builds the application without listening, so tests and `main.ts` configure it identically. */
/** The path of a request, without anything that says where a family is. */
export function loggablePath(url: string): string {
  return (url.split('?')[0] ?? '').replace(/(\/locations\/pincode\/)[^/]+/, '$1:pincode');
}

export async function createApp(
  env: ApiEnv,
  overrides: { storage?: ObjectStorage } = {},
): Promise<NestFastifyApplication> {
  const quiet = env.LOG_LEVEL === 'silent';
  const adapter = new FastifyAdapter({
    logger: quiet
      ? false
      : {
          level: env.LOG_LEVEL,
          // Request logs keep the method and path only: no query string (a family's location,
          // a child's search), no PIN code and no IP address.
          serializers: {
            req: (request: { method: string; url: string }) => ({
              method: request.method,
              url: loggablePath(request.url),
            }),
          },
        },
  });

  if (env.NODE_ENV === 'production' && env.WEBHOOK_SIGNING_KEY === DEV_WEBHOOK_SIGNING_KEY) {
    throw new Error('Set WEBHOOK_SIGNING_KEY: the development key is public');
  }
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.forRoot(env, overrides),
    adapter,
    {
      logger: quiet ? false : undefined,
      // Webhook signatures (N4) are computed over the exact bytes received.
      rawBody: true,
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
  // Places files (N1): one JSON place per line, and tab-separated PIN codes.
  for (const type of ['application/x-ndjson', 'text/tab-separated-values']) {
    app
      .getHttpAdapter()
      .getInstance()
      .addContentTypeParser(
        type,
        { parseAs: 'string', bodyLimit: 10 * 1024 * 1024 },
        (_request, body, done) => done(null, body),
      );
  }
  // Stock files (N3) from Excel arrive as bytes; the controller checks the size and the format.
  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser(
      STOCK_FILE_CONTENT_TYPES.xlsx,
      { parseAs: 'buffer', bodyLimit: 10 * 1024 * 1024 },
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
