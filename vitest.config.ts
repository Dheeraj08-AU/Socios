import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    globalSetup: ['packages/db/test/global-setup.ts'],
    // Database tests start a real PostgreSQL server, which is slow on first use.
    hookTimeout: 120_000,
    testTimeout: 30_000,
  },
});
