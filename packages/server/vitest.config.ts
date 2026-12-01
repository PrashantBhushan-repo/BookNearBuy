import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // The first run builds the Postgres image, which can take a few minutes.
    hookTimeout: 600_000,
    testTimeout: 60_000,
  },
});
