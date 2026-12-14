import { BullMQOtel } from 'bullmq-otel';

/**
 * BullMQ's OpenTelemetry bridge (N8): adding a job records the caller's trace context in the job,
 * and the worker continues that trace, so an API request and the job it queued are one trace.
 * Without a tracer installed (tracing off) it does nothing.
 */
export function queueTelemetry(): BullMQOtel {
  return new BullMQOtel({ tracerName: 'booknearbuy-queues' });
}
