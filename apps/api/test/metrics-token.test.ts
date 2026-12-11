import { describe, expect, it } from 'vitest';
import { metricsAllowed } from '../src/metrics/metrics.controller.js';

describe('the metrics token', () => {
  const token = 'a-long-random-metrics-token-1234';

  it('is not needed when none is configured', () => {
    expect(metricsAllowed(undefined, '')).toBe(true);
  });

  it('is needed, exactly, when one is configured', () => {
    expect(metricsAllowed(`Bearer ${token}`, token)).toBe(true);
    expect(metricsAllowed(undefined, token)).toBe(false);
    expect(metricsAllowed(token, token)).toBe(false);
    expect(metricsAllowed(`Bearer ${token}x`, token)).toBe(false);
  });
});
