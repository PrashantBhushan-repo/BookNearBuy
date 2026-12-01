import { BadRequestException } from '@nestjs/common';
import type { z } from 'zod';

/**
 * Checks outside input (query, body, params) against a Zod schema. On failure the client gets a
 * 400 that lists each problem by field, and the handler never runs with bad data.
 */
export function validate<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
): z.output<Schema> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new BadRequestException({
    message: 'Invalid request',
    problems: result.error.issues.map((issue) => ({
      field: issue.path.join('.') || '(root)',
      message: issue.message,
    })),
  });
}
