import { describe, expect, it } from 'vitest';
import { fetchServiceStatus } from '../lib/service-status';

const respond =
  (body: unknown, status = 200): typeof fetch =>
  async () =>
    Response.json(body, { status });

const health = (redis: 'ok' | 'down') => ({
  status: redis === 'ok' ? 'ok' : 'degraded',
  checks: { database: 'ok', redis },
  checkedAt: '2026-12-01T10:00:00.000Z',
});

const API_URL = 'http://api.test';

describe('fetchServiceStatus', () => {
  it('reports every service when healthy', async () => {
    await expect(fetchServiceStatus(API_URL, respond(health('ok')))).resolves.toEqual({
      api: 'ok',
      database: 'ok',
      redis: 'ok',
    });
  });

  it('keeps the details from a 503 response', async () => {
    await expect(fetchServiceStatus(API_URL, respond(health('down'), 503))).resolves.toEqual({
      api: 'ok',
      database: 'ok',
      redis: 'down',
    });
  });

  it('reports the API as down when the request fails', async () => {
    const refused: typeof fetch = async () => {
      throw new TypeError('connection refused');
    };

    await expect(fetchServiceStatus(API_URL, refused)).resolves.toMatchObject({ api: 'down' });
  });

  it('reports the API as down when the body is not a health response', async () => {
    await expect(fetchServiceStatus(API_URL, respond({ hello: 'world' }))).resolves.toMatchObject({
      api: 'down',
    });
  });
});
