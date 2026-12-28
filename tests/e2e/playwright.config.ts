// E2E, hostile-pane and accessibility suites (TEST-PLAN §3.16–3.18) against the compose e2e stack
// (`pnpm e2e:up`). G6: Chromium, Firefox and WebKit, no retries, no skips, no `.only`
// (TEST-PLAN §5.3).
import { defineConfig, devices } from '@playwright/test';

import { APP_URL } from './support/env.ts';

const ci = process.env['CI'] === 'true';

export default defineConfig({
  testDir: './specs',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  failOnFlakyTests: true,
  workers: ci ? 2 : 4,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: '../../playwright-report' }],
    ['./support/zero-skip-reporter.ts'],
  ],
  outputDir: '../../test-results',
  use: {
    baseURL: APP_URL,
    // The `tls` proxy's certificates come from Caddy's local CA (OQ-74).
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
