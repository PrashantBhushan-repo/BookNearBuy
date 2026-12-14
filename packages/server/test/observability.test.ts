import { Writable } from 'node:stream';
import { trace } from '@opentelemetry/api';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { Queue, Worker } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger, PinoNestLogger } from '../src/observability/logger.js';
import { queueTelemetry } from '../src/observability/queue-telemetry.js';
import {
  createTracerProvider,
  installTracerProvider,
  tracingEnvSchema,
} from '../src/observability/tracing.js';
import { startRedis } from '../src/testing/index.js';

const exporter = new InMemorySpanExporter();
const provider = createTracerProvider('booknearbuy-test', exporter);
installTracerProvider(provider);
const tracer = trace.getTracer('test');

/** A logger that writes its JSON lines into an array. */
function capturedLogger(): {
  lines: Record<string, unknown>[];
  logger: ReturnType<typeof createLogger>;
} {
  const lines: Record<string, unknown>[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
      done();
    },
  });
  return { lines, logger: createLogger('booknearbuy-test', { LOG_LEVEL: 'debug' }, {}, sink) };
}

describe('logs', () => {
  it('writes JSON lines with the service and, inside a span, its trace and span id', () => {
    const { lines, logger } = capturedLogger();
    logger.info('outside');
    tracer.startActiveSpan('work', (span) => {
      logger.info('inside');
      span.end();
    });
    expect(lines[0]).toMatchObject({ level: 'info', service: 'booknearbuy-test', msg: 'outside' });
    expect(lines[0]).not.toHaveProperty('trace_id');
    expect(lines[1]?.trace_id).toMatch(/^[0-9a-f]{32}$/);
    expect(lines[1]?.span_id).toMatch(/^[0-9a-f]{16}$/);
  });

  it("writes Nest's log calls as the same JSON, with the context and an error's stack", () => {
    const { lines, logger } = capturedLogger();
    const nest = new PinoNestLogger(logger);
    nest.log('Feeds built', 'FeedsProcessor');
    nest.error('Import failed', 'Error: boom\n    at x', 'CatalogImporter');
    nest.warn({ provider: 'crossword-n1', skipped: 2 }, 'SyncRunner');
    expect(lines[0]).toMatchObject({
      level: 'info',
      msg: 'Feeds built',
      context: 'FeedsProcessor',
    });
    expect(lines[1]).toMatchObject({
      level: 'error',
      msg: 'Import failed',
      context: 'CatalogImporter',
      stack: 'Error: boom\n    at x',
    });
    expect(lines[2]).toMatchObject({ level: 'warn', provider: 'crossword-n1', skipped: 2 });
  });
});

describe('traces', () => {
  it('never export an address, a browser, a query string or a PIN code', async () => {
    await provider.forceFlush();
    exporter.reset();
    const span = tracer.startSpan('fetch GET http://127.0.0.1:3001/api/v1/search?q=matilda');
    span.setAttributes({
      'client.address': '203.0.113.9',
      'user_agent.original': 'Mozilla/5.0',
      'url.full': 'http://127.0.0.1:3001/api/v1/search?q=matilda',
      'url.path': '/api/v1/locations/pincode/440012',
      'http.response.status_code': 200,
    });
    span.end();
    await provider.forceFlush();
    const [exported] = exporter.getFinishedSpans();
    expect(exported?.name).toBe('fetch GET http://127.0.0.1:3001/api/v1/search');
    expect(exported?.attributes).toEqual({
      'url.full': 'http://127.0.0.1:3001/api/v1/search',
      'url.path': '/api/v1/locations/pincode/:pincode',
      'http.response.status_code': 200,
    });
  });
});

describe('a queued job', () => {
  let redis: StartedRedisContainer;

  beforeAll(async () => {
    redis = await startRedis();
  });

  afterAll(async () => {
    await redis?.stop();
  });

  it('continues the trace of the request that queued it', async () => {
    const connection = { url: redis.getConnectionUrl() };
    const telemetry = queueTelemetry();
    const queue = new Queue('trace-test', { connection, telemetry });
    let seenTraceId: string | undefined;
    const done = new Promise<void>((resolve) => {
      const worker = new Worker(
        'trace-test',
        async () => {
          seenTraceId = trace.getActiveSpan()?.spanContext().traceId;
        },
        { connection, telemetry },
      );
      worker.on('completed', () => void worker.close().then(resolve));
    });

    const requestTraceId = await tracer.startActiveSpan(
      'GET /api/v1/admin/imports',
      async (span) => {
        await queue.add('import', { file: 'books.csv' });
        span.end();
        return span.spanContext().traceId;
      },
    );
    await done;
    await queue.close();

    expect(seenTraceId).toBe(requestTraceId);
  });
});

describe('tracing settings', () => {
  it('are off when no endpoint is set or it is empty, and refuse a bad endpoint', () => {
    expect(tracingEnvSchema.parse({}).OTEL_EXPORTER_OTLP_ENDPOINT).toBeUndefined();
    expect(
      tracingEnvSchema.parse({ OTEL_EXPORTER_OTLP_ENDPOINT: '' }).OTEL_EXPORTER_OTLP_ENDPOINT,
    ).toBeUndefined();
    expect(
      tracingEnvSchema.parse({ OTEL_TRACES_SAMPLER_ARG: '0.25' }).OTEL_TRACES_SAMPLER_ARG,
    ).toBe(0.25);
    expect(() => tracingEnvSchema.parse({ OTEL_EXPORTER_OTLP_ENDPOINT: 'collector' })).toThrow();
  });
});
