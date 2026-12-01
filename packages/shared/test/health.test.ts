import { describe, expect, it } from 'vitest';
import { healthResponseSchema } from '../src/health.js';

const healthy = {
  status: 'ok',
  checks: { database: 'ok', redis: 'ok' },
  checkedAt: '2026-12-01T10:00:00.000Z',
};

describe('healthResponseSchema', () => {
  it('accepts a healthy response', () => {
    expect(healthResponseSchema.parse(healthy)).toEqual(healthy);
  });

  it('rejects an unknown dependency status', () => {
    const response = { ...healthy, checks: { database: 'slow', redis: 'ok' } };

    expect(healthResponseSchema.safeParse(response).success).toBe(false);
  });
});
