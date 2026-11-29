import { defineConfig } from '@playwright/test';
import workspaceConfig from './playwright.config';

const baseURL = 'http://127.0.0.1:4174';

export default defineConfig({
  ...workspaceConfig,
  testDir: './tests/model',
  outputDir: 'test-results/model',
  workers: 1,
  timeout: 1_200_000,
  expect: { timeout: 1_200_000 },
  use: {
    ...workspaceConfig.use,
    baseURL,
    channel: 'chrome',
    trace: 'off'
  },
  webServer: {
    command: 'pnpm --filter @veilmetry/web preview --host 127.0.0.1 --port 4174',
    url: baseURL,
    timeout: 30_000
  }
});
