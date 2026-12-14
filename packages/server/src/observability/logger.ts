import { trace } from '@opentelemetry/api';
import { pino, type Logger, type LoggerOptions } from 'pino';
import type { BaseEnv } from '../config/env.js';

export type { Logger } from 'pino';

/**
 * One JSON log format for every process (N8). Each line names the service, and, inside a traced
 * request or job, carries the trace and span id, so a log line and its trace find each other.
 */
export function createLogger(
  service: string,
  env: Pick<BaseEnv, 'LOG_LEVEL'>,
  options: Pick<LoggerOptions, 'serializers'> = {},
  destination?: pino.DestinationStream,
): Logger {
  const config: LoggerOptions = {
    level: env.LOG_LEVEL,
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    mixin: traceFields,
    ...options,
  };
  return destination ? pino(config, destination) : pino(config);
}

/** The active span's ids, if any: empty when tracing is off. */
export function traceFields(): Record<string, string> {
  const span = trace.getActiveSpan();
  if (!span) return {};
  const { traceId, spanId } = span.spanContext();
  return { trace_id: traceId, span_id: spanId };
}

/**
 * Nest's logger interface written through pino, so `new Logger(Context).log(...)` in any service
 * produces the same JSON as the request logs. Nest passes the context as the last argument.
 */
export class PinoNestLogger {
  constructor(private readonly logger: Logger) {}

  log(message: unknown, ...rest: unknown[]): void {
    this.write('info', message, rest);
  }
  error(message: unknown, ...rest: unknown[]): void {
    this.write('error', message, rest);
  }
  warn(message: unknown, ...rest: unknown[]): void {
    this.write('warn', message, rest);
  }
  debug(message: unknown, ...rest: unknown[]): void {
    this.write('debug', message, rest);
  }
  verbose(message: unknown, ...rest: unknown[]): void {
    this.write('trace', message, rest);
  }
  fatal(message: unknown, ...rest: unknown[]): void {
    this.write('fatal', message, rest);
  }

  private write(level: pino.Level, message: unknown, rest: unknown[]): void {
    const context = typeof rest.at(-1) === 'string' ? (rest.pop() as string) : undefined;
    // Nest's error(message, stack, context): the stack arrives as a string before the context.
    const stack =
      level === 'error' && typeof rest[0] === 'string' ? (rest.shift() as string) : undefined;
    const fields: Record<string, unknown> = {};
    if (context) fields.context = context;
    if (stack) fields.stack = stack;
    if (message instanceof Error) {
      this.logger[level]({ ...fields, err: message }, message.message);
    } else if (typeof message === 'object' && message !== null) {
      this.logger[level]({ ...fields, ...message });
    } else {
      this.logger[level](fields, String(message));
    }
  }
}
