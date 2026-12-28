// Post-deploy smoke (TESTING §4.11, TEST-PLAN §3.22): `pnpm test:smoke` against a deployed
// environment. SMOKE_MODE picks the cases:
//   staging    — G8, after a staging deploy: every case; signs in by magic link (Mailpit).
//   production — G9, after a production deploy: every case; signs in with the smoke session.
//   weekly     — read-only production check (smoke-weekly.yml): TC-SMK-001, 003, 004, 005 (OQ-14).
// Variables: tests/smoke/support/env.ts. Retries 0 and no skips, like every gate.
import { defineConfig, devices } from '@playwright/test';

import { MODE, SMOKE } from './support/env.ts';

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: true,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // Tags select the cases per mode; a filtered-out case is not run, so it is not a skip.
  grep:
    MODE === 'weekly' ? /@weekly/ : MODE === 'staging' ? /@staging|@deploy/ : /@production|@deploy/,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: '../../playwright-report-smoke' }],
    ['../e2e/support/zero-skip-reporter.ts'],
  ],
  outputDir: '../../test-results-smoke',
  use: { baseURL: SMOKE.appUrl, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
