/**
 * Next.js calls `register` once when the server starts (N8). Tracing runs only in the Node.js
 * runtime and only when an OTLP endpoint is configured; Next.js then traces each page render and
 * passes the trace to the API in a `traceparent` header on its fetches.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    const { startTracing } = await import('./instrumentation.node');
    startTracing();
  }
}
