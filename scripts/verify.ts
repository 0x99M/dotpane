// `pnpm verify`: every check a PR must pass, in CI order (TEST-PLAN §5). Stops at the first failure.
// Each step runs within a memory limit of its own (scripts/budget.ts, OQ-159), one after another.
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

import { writeStamp } from './lib/verify-stamp.ts';

const steps: [string, string][] = [
  ['lint', 'pnpm lint'],
  ['typecheck', 'pnpm typecheck'],
  ['traceability', 'pnpm check:trace'],
  ['dependencies', 'pnpm check:deps'],
  ['workflows', 'pnpm check:workflows'],
  ['migrations', 'pnpm check:migrations'],
  ['unit', 'pnpm test'],
  ['integration', 'pnpm test:integration'],
  ['contract', 'pnpm test:contract'],
  ['security', 'pnpm test:security'],
  // The public site: build, check:metadata, browser checks (docs/SITE.md §7).
  ['site', 'pnpm --filter @dotpane/site check'],
  ['coverage', 'pnpm coverage'],
];

/**
 * Removes the Testcontainers containers (Postgres, Redis, Mailpit, Ryuk) created since `since`.
 * The suites never stop them; Ryuk does, about ten seconds after a run exits, which is during the
 * next step. Removing a container drops its veth interface, and Chromium aborts in-flight loads
 * on a network change (net::ERR_NETWORK_CHANGED failed TC-SITE-007 that way); when Ryuk misses
 * them they stay up for days. So each step's containers go before the next step starts. Only
 * containers created during this run: other Testcontainers users on the machine are left alone.
 * Without Docker (external DP_TEST_* servers) there is nothing to do.
 */
function removeTestContainers(since: number): void {
  const list = spawnSync(
    'docker',
    ['ps', '--all', '--quiet', '--filter', 'label=org.testcontainers=true'],
    { encoding: 'utf8' },
  );
  if (list.status !== 0) return;
  const ids = list.stdout.split('\n').filter((id) => id !== '');
  if (ids.length === 0) return;
  const created = spawnSync('docker', ['inspect', '--format', '{{.Id}} {{.Created}}', ...ids], {
    encoding: 'utf8',
  });
  if (created.status !== 0) return;
  const ours = created.stdout.split('\n').flatMap((line) => {
    const [id, at] = line.split(' ');
    return id !== undefined && at !== undefined && Date.parse(at) >= since ? [id] : [];
  });
  if (ours.length > 0) spawnSync('docker', ['rm', '--force', '--volumes', ...ours]);
}

const git = (...args: string[]) => {
  const r = spawnSync('git', args, { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
};
/** HEAD, when the checkout has no changes at all (tracked or untracked); else null. */
const cleanHead = () => (git('status', '--porcelain') === '' ? git('rev-parse', 'HEAD') : null);

const headAtStart = cleanHead();
rmSync('.vitest-reports', { recursive: true, force: true });
const started = performance.now();
const startedAt = Date.now() - 1000;
for (const [name, command] of steps) {
  const t0 = performance.now();
  console.log(`\n▶ verify: ${name} — ${command}`);
  const { status } = spawnSync(process.execPath, ['scripts/budget.ts', 'sh', '-c', command], {
    stdio: 'inherit',
  });
  removeTestContainers(startedAt);
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  if (status !== 0) {
    console.error(`\n✖ verify failed at "${name}" after ${secs}s`);
    process.exit(status ?? 1);
  }
  console.log(`✔ ${name} (${secs}s)`);
}
console.log(`\n✔ verify passed in ${((performance.now() - started) / 1000).toFixed(1)}s`);
// Only a clean checkout that stayed on one commit throughout gets the record that
// `pnpm deploy:prod` reuses (scripts/lib/verify-stamp.ts).
if (headAtStart !== null && headAtStart !== '' && cleanHead() === headAtStart) {
  writeStamp(resolve(git('rev-parse', '--git-common-dir')), {
    commit: headAtStart,
    node: process.version,
    at: new Date().toISOString(),
  });
  console.log(`  recorded for ${headAtStart.slice(0, 12)}: pnpm deploy:prod won't run it again`);
}
