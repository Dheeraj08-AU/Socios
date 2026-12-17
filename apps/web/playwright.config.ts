import { defineConfig } from '@playwright/test';

/** T-01 against the development mock. A fresh server keeps mock state at the fixtures. */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  use: {
    baseURL: 'http://localhost:3102',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run web:build && npx next start apps/web -p 3102',
    cwd: '../..',
    url: 'http://localhost:3102/signin',
    reuseExistingServer: false,
    timeout: 180_000,
    env: { HIAB_WEB_MOCKS: '1', HIAB_API_ORIGIN: 'http://localhost:3102' },
  },
});
