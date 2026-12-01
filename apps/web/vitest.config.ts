import { defineConfig } from 'vitest/config';

// Unit tests only; e2e/ is run by Playwright (`pnpm e2e`).
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
  },
});
