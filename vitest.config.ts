// One Vitest config, six projects (TEST-PLAN §2.2). Coverage thresholds (TESTING §3) are
// enforced on the *merged* report of all suites (`pnpm coverage`, TEST-PLAN §7 R-19),
// because some code is only reachable from integration or security tests.
import { readdirSync, statSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

import { ZeroSkipReporter } from './tooling/vitest/zero-skip-reporter.ts';

const SOURCE_ROOTS = ['apps', 'packages', 'tooling'];
const KINDS = ['int', 'contract', 'sec', 'kms', 'migration'] as const;
const roots = ['{apps,packages,tooling}/*/src/**', 'scripts/**', 'tooling/vitest/**'];
const files = (suffix: string) => roots.map((r) => `${r}/*.${suffix}.{ts,tsx}`);

/** Every workspace package with a src/ directory gets the 80% line floor. */
function perPackageThresholds(): Record<string, { lines: number }> {
  const out: Record<string, { lines: number }> = {};
  for (const top of SOURCE_ROOTS) {
    for (const name of readdirSync(top)) {
      try {
        if (statSync(`${top}/${name}/src`).isDirectory())
          out[`${top}/${name}/src/**`] = { lines: 80 };
      } catch {
        // no src/ (e.g. tooling/vitest) — not a package
      }
    }
  }
  return out;
}

/** TESTING §3: ≥ 95% lines and branches for the security-critical modules (TEST-PLAN §2.3). */
const CRITICAL = { lines: 95, branches: 95 };
const criticalThresholds = {
  'packages/net-guard/src/**': CRITICAL,
  'packages/crypto/src/**': CRITICAL,
  'apps/api/src/proxy/**': CRITICAL,
  'apps/egress/src/{verify,fetch}/**': CRITICAL,
  'apps/api/src/auth/{session,magic-link}/**': CRITICAL,
  'packages/shared/src/{manifest,layout}/**': CRITICAL,
  'apps/api/src/layout/validate*.ts': CRITICAL,
  'packages/frame-host/src/validate/**': CRITICAL,
  // LR-23: the security-critical code written since the list was first made.
  'apps/api/src/shares/**': CRITICAL,
  'apps/api/src/billing/**': CRITICAL,
  'apps/api/src/mcp/**': CRITICAL,
  'apps/api/src/market/**': CRITICAL,
  'apps/api/src/secrets/**': CRITICAL,
  'apps/usercontent/src/headers.ts': CRITICAL,
};

const gate = process.env['DP_COVERAGE_GATE'] === '1';
// Each suite writes a blob report; `pnpm coverage` merges them (TEST-PLAN §7 R-19).
const blob = process.env['DP_BLOB'];
// Two at a time by default, so a suite stays well inside the memory a step may use on the owner's
// machine (scripts/budget.ts, OQ-159: the unit suite then needs about 2 GB; with half the cores
// it was twice that). DP_TEST_WORKERS overrides: a number or a percentage.
const workers = process.env['DP_TEST_WORKERS'] ?? '2';

export default defineConfig({
  resolve: { conditions: ['@dotpane/source', 'module', 'node', 'development|production'] },
  ssr: { resolve: { conditions: ['@dotpane/source', 'module', 'node', 'development|production'] } },
  test: {
    maxWorkers: workers,
    // The site's example panes import their style.css as raw text (apps/site/src/lib/examples.ts);
    // Vitest empties CSS imports unless they are processed.
    css: { include: [/apps\/site\/src\/content\/panes\/.+\.css/] },
    reporters: [
      'default',
      new ZeroSkipReporter({ projects: ['security'] }),
      ...(blob === undefined
        ? []
        : [
            ['blob', { outputFile: `.vitest-reports/${blob}.json` }] as [
              'blob',
              { outputFile: string },
            ],
          ]),
    ],
    coverage: {
      provider: 'v8',
      include: ['{apps,packages,tooling}/*/src/**/*.{ts,tsx}'],
      exclude: ['**/*.test.{ts,tsx}', '**/main.ts', '**/bin/**', 'packages/config/**'],
      reporter: ['text-summary', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      thresholds: gate ? { ...perPackageThresholds(), ...criticalThresholds } : {},
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: files('test'),
          exclude: ['**/node_modules/**', ...KINDS.flatMap((k) => files(`${k}.test`))],
        },
      },
      ...KINDS.map((kind) => ({
        extends: true as const,
        test: {
          name: {
            int: 'integration',
            contract: 'contract',
            sec: 'security',
            kms: 'kms',
            migration: 'migration',
          }[kind],
          include: files(`${kind}.test`),
          // TC-PX-044: every api test app in the security project sweeps for secrets on close.
          ...(kind === 'sec' ? { env: { DP_SEC03_SWEEP: '1' } } : {}),
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      })),
    ],
  },
});
