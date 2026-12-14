import { redactSpanAttributes, redactSpanName } from '@booknearbuy/shared';
import { context, propagation, trace, type Context } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  TracerProvider,
  type ReadableSpan,
  type Span,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';

/**
 * The same rule as the API's tracing (`packages/server/src/observability/tracing.ts`): nothing
 * leaves the process that says who a visitor is or what they searched for. Next.js's own spans
 * carry the full page and fetch URLs, query strings included, so the website needs it most.
 */
class RedactingSpanProcessor implements SpanProcessor {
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

export function startTracing(): void {
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ [ATTR_SERVICE_NAME]: 'booknearbuy-web' }),
    spanProcessors: [
      new RedactingSpanProcessor(new BatchSpanProcessor({ exporter: new OTLPTraceExporter() })),
    ],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(provider);
  // Next.js traces its fetches but does not tell the API about it. Node's fetch reports every
  // request on a diagnostics channel, where this adds the `traceparent` header, so the API's
  // spans join the page's trace.
  registerInstrumentations({ instrumentations: [new UndiciInstrumentation()] });
}
