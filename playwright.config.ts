import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4173';

export default defineConfig({
  testDir: './tests/browser',
  outputDir: 'test-results/browser',
  use: { ...devices['Desktop Chrome'], baseURL, trace: 'retain-on-failure' },
  webServer: {
    command: 'pnpm --filter @veilmetry/web preview --host 127.0.0.1 --port 4173',
    url: baseURL,
    timeout: 30_000
  }
});
