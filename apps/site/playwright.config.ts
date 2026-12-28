// Browser checks of the built site (docs/SITE.md §7, TEST-PLAN §3.24): served by the same
// static server as production, Chromium only, no retries, no skips.
import { defineConfig, devices } from '@playwright/test';

export const PORT = 4340;

// A percentage stays a string for Playwright; anything else must be a whole number.
function siteWorkers(value: string | undefined): number | string {
  if (value === undefined || value === '') return 2;
  if (value.endsWith('%')) return value;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1)
    throw new Error(`DP_TEST_WORKERS must be a number or a percentage, not ${value}`);
  return n;
}

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  failOnFlakyTests: true,
  // Two browsers at a time, like the Vitest suites (OQ-159): with 4 the step reached the 4 GB
  // budget on 2026-12-05. DP_TEST_WORKERS overrides: a number or a percentage.
  workers: siteWorkers(process.env['DP_TEST_WORKERS']),
  timeout: 60_000,
  reporter: [['list'], ['../../tests/e2e/support/zero-skip-reporter.ts']],
  outputDir: '../../test-results/site',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `node scripts/serve.ts dist ${PORT}`,
    url: `http://127.0.0.1:${PORT}/healthz`,
    reuseExistingServer: false,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
