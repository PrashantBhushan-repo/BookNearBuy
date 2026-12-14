import { register } from 'node:module';
import { context, propagation, trace, type Context } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  ParentBasedSampler,
  TraceIdRatioBasedSampler,
  TracerProvider,
  type ReadableSpan,
  type Span,
  type SpanExporter,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';
import { redactSpanAttributes, redactSpanName } from '@booknearbuy/shared';
import { z } from 'zod';

/**
 * Tracing is off unless an OTLP endpoint is set: tests and a plain `pnpm dev` pay nothing for it.
 * The standard OpenTelemetry variables are used, so any collector or vendor works unchanged.
 */
export const tracingEnvSchema = z.object({
  OTEL_EXPORTER_OTLP_ENDPOINT: z.preprocess((value) => value || undefined, z.url().optional()),
  /** Share of new traces kept, 0 to 1. A trace started upstream keeps its parent's decision. */
  OTEL_TRACES_SAMPLER_ARG: z.coerce.number().min(0).max(1).default(1),
});

/**
 * Takes out of every span what must never leave the process: addresses, browsers, query strings
 * (a child's search, a family's location) and PIN codes. It runs in `onEnding`, while the span can
 * still be changed, so the exporter only ever sees the clean copy.
 */
export class RedactingSpanProcessor implements SpanProcessor {
  constructor(private readonly next: SpanProcessor) {}

  onStart(span: Span, parentContext: Context): void {
    this.next.onStart(span, parentContext);
  }

  onEnding(span: Span): void {
    const clean = redactSpanAttributes(span.attributes);
    for (const key of Object.keys(span.attributes)) {
      if (!(key in clean)) Reflect.deleteProperty(span.attributes, key);
    }
    Object.assign(span.attributes, clean);
    span.updateName(redactSpanName(span.name));
    this.next.onEnding?.(span);
  }

  onEnd(span: ReadableSpan): void {
    this.next.onEnd(span);
  }

  forceFlush(): Promise<void> {
    return this.next.forceFlush();
  }

  shutdown(): Promise<void> {
    return this.next.shutdown();
  }
}

/** A provider whose spans pass through the redaction before reaching the exporter. */
export function createTracerProvider(
  service: string,
  exporter: SpanExporter,
  ratio = 1,
): TracerProvider {
  return new TracerProvider({
    resource: resourceFromAttributes({ [ATTR_SERVICE_NAME]: service }),
    sampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(ratio) }),
    spanProcessors: [new RedactingSpanProcessor(new BatchSpanProcessor({ exporter }))],
  });
}

/** Makes `provider` the process's tracer, with async context and W3C `traceparent` headers. */
export function installTracerProvider(provider: TracerProvider): void {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(provider);
}

/** Paths that are polled all day and would bury real traces. */
const UNTRACED_PATHS = /^\/api\/v1\/(metrics|health)/;

/**
 * Starts tracing for this process, if configured. Call it from a file loaded with `node --import`
 * before anything else, so `http`, `pg`, `ioredis` and `undici` are patched before first use.
 */
export function startTracing(service: string, source: NodeJS.ProcessEnv = process.env): boolean {
  const env = tracingEnvSchema.parse(source);
  if (!env.OTEL_EXPORTER_OTLP_ENDPOINT) return false;

  // ES modules are patched through a loader hook; CommonJS ones through `require`.
  register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);
  const provider = createTracerProvider(
    service,
    new OTLPTraceExporter(),
    env.OTEL_TRACES_SAMPLER_ARG,
  );
  installTracerProvider(provider);
  registerInstrumentations({
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (request) => UNTRACED_PATHS.test(request.url ?? ''),
        // Calls to the trace collector itself would trace themselves forever.
        ignoreOutgoingRequestHook: (request) => (request.path ?? '').startsWith('/v1/traces'),
      }),
      new PgInstrumentation({ enhancedDatabaseReporting: false }),
      new IORedisInstrumentation(),
      new UndiciInstrumentation(),
    ],
  });
  // Send what is buffered before the process exits (deploys, Ctrl+C).
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => void provider.shutdown());
  }
  return true;
}
