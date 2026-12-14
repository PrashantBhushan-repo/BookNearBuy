/**
 * Loaded with `node --import ./dist/tracing.js` before the app itself (N8), so the libraries it
 * uses are patched before their first import. Does nothing unless OTEL_EXPORTER_OTLP_ENDPOINT is
 * set.
 */
import { startTracing } from '@booknearbuy/server/tracing';

startTracing('booknearbuy-worker');
