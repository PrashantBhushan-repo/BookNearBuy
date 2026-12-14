import { describe, expect, it } from 'vitest';
import { apiEnvSchema, EnvValidationError, loadEnv } from '../src/config/env.js';

const valid = {
  DATABASE_URL: 'postgres://user:secret@localhost:5432/app',
  REDIS_URL: 'redis://localhost:6379',
  API_PORT: '3001',
  S3_ENDPOINT: 'http://127.0.0.1:8333',
  S3_BUCKET: 'booknearbuy',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
  ADMIN_API_TOKEN: 'a-long-enough-local-test-token',
};

function problemsFor(source: Record<string, string | undefined>): string[] {
  try {
    loadEnv(apiEnvSchema, source);
  } catch (error) {
    if (error instanceof EnvValidationError) return error.problems;
    throw error;
  }
  return [];
}

describe('loadEnv', () => {
  it('parses values and applies defaults', () => {
    expect(loadEnv(apiEnvSchema, valid)).toMatchObject({
      API_PORT: 3001,
      API_HOST: '127.0.0.1',
      NODE_ENV: 'development',
    });
  });

  it('lists every missing variable at once', () => {
    expect(problemsFor({})).toEqual([
      'DATABASE_URL is missing',
      'REDIS_URL is missing',
      'S3_ENDPOINT is missing',
      'S3_BUCKET is missing',
      'S3_ACCESS_KEY_ID is missing',
      'S3_SECRET_ACCESS_KEY is missing',
      'API_PORT is missing',
      'ADMIN_API_TOKEN is missing',
    ]);
  });

  it('rejects a URL with the wrong protocol and a port out of range', () => {
    const problems = problemsFor({
      ...valid,
      REDIS_URL: 'http://localhost:6379',
      API_PORT: '70000',
    });

    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^REDIS_URL/);
    expect(problems[1]).toMatch(/^API_PORT/);
  });

  it('believes only our own proxies: loopback by default, IPs or ranges when set (N8)', () => {
    expect(loadEnv(apiEnvSchema, valid).TRUSTED_PROXIES).toEqual(['127.0.0.1', '::1']);
    expect(
      loadEnv(apiEnvSchema, { ...valid, TRUSTED_PROXIES: '10.0.0.0/8, fd00::/8' }).TRUSTED_PROXIES,
    ).toEqual(['10.0.0.0/8', 'fd00::/8']);
    expect(() => loadEnv(apiEnvSchema, { ...valid, TRUSTED_PROXIES: 'everyone' })).toThrow(
      EnvValidationError,
    );
  });

  it('refuses a short admin token', () => {
    expect(problemsFor({ ...valid, ADMIN_API_TOKEN: 'secret' })).toEqual([
      'ADMIN_API_TOKEN: must be at least 24 characters',
    ]);
  });

  it('does not repeat secret values in the error', () => {
    const problems = problemsFor({ ...valid, DATABASE_URL: 'mysql://user:hunter2@localhost/app' });

    expect(problems.join(' ')).not.toContain('hunter2');
  });
});
