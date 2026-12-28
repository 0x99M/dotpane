// TC-LD-003 (TEST-PLAN §3.19, NFR-02): canvas time to interactive. Part of the load gate (G7),
// not G6: Chromium only, one worker so timings aren't shared with other tests.
import { defineConfig, devices } from '@playwright/test';

import { APP_URL } from './support/env.ts';

export default defineConfig({
  testDir: './perf',
  forbidOnly: true,
  retries: 0,
  workers: 1,
  timeout: 180_000,
  reporter: [['list'], ['./support/zero-skip-reporter.ts']],
  outputDir: '../../test-results/perf',
  use: { baseURL: APP_URL, ignoreHTTPSErrors: true, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
