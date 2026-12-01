import { describe, expect, it } from 'vitest';
import { apiEnvSchema, EnvValidationError, loadEnv } from '../src/config/env.js';

const valid = {
  DATABASE_URL: 'postgres://user:secret@localhost:5432/app',
  REDIS_URL: 'redis://localhost:6379',
  API_PORT: '3001',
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
      'API_PORT is missing',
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

  it('does not repeat secret values in the error', () => {
    const problems = problemsFor({ ...valid, DATABASE_URL: 'mysql://user:hunter2@localhost/app' });

    expect(problems.join(' ')).not.toContain('hunter2');
  });
});
