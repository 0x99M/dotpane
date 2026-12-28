// Restore drill, TC-DR-001 (NFR-05, TDD §16.4): restore the newest Postgres and
// Infisical-Postgres backups into a **temporary drill-… environment** (LR-83: there is no
// staging), then run the smoke suite against it. RAILWAY-SETUP §11 is the whole procedure, which
// must come first: the copy's Paddle variables and scheduled jobs removed, its origins pointed at
// itself, Infisical's root keys typed from the off-machine copy. TC-SMK-003's
// pane sends SMOKE_TOKEN to api.github.com, so a green smoke also proves the restored secret
// still decrypts through the restored Infisical. Run by hand before launch, then monthly.
//
//   node scripts/restore-drill.ts          # dry run: shows which backups would be restored
//   node scripts/restore-drill.ts --yes    # restores them (the drill environment’s data is replaced)
//
// Environment: RAILWAY_API_TOKEN (an account token: restoring volumes is beyond a project
// token), RAILWAY_PROJECT_ID, RAILWAY_ENVIRONMENT_ID (the drill environment's), and the smoke variables for it
// (tests/smoke/support/env.ts). Refuses any environment not named `drill-…`, and any with `production` in its name.
import { spawnSync } from 'node:child_process';

import {
  environmentName,
  latestBackup,
  restoreBackup,
  serviceIds,
  type Target,
  volumeInstances,
  waitForDeployment,
  waitForWorkflow,
} from './lib/railway.ts';

const DATABASES = ['postgres', 'infisical-postgres'] as const;

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    console.error(`restore-drill: ${name} is required`);
    process.exit(2);
  }
  return value;
}

const target: Target = {
  token: { account: env('RAILWAY_API_TOKEN') },
  projectId: env('RAILWAY_PROJECT_ID'),
  environmentId: env('RAILWAY_ENVIRONMENT_ID'),
};
const confirmed = process.argv.includes('--yes');
const minutes = (ms: number) =>
  `${String(Math.floor(ms / 60_000))}m ${String(Math.round((ms % 60_000) / 1000))}s`;

try {
  const name = await environmentName(fetch, target);
  // LR-83: there is no staging; the drill runs in a temporary environment named drill-…, and
  // never in production, by name.
  if (!/^drill-[a-z0-9-]+$/u.test(name) || name.includes('production'))
    throw new Error(`refusing to restore into "${name}": only a temporary drill-… environment`);

  const volumes = await volumeInstances(fetch, target);
  const plan = [];
  for (const db of DATABASES) {
    const volume = volumes.get(db);
    if (volume === undefined) throw new Error(`no volume for "${db}" in the drill environment`);
    const backup = await latestBackup(fetch, target.token, volume);
    if (backup === undefined) throw new Error(`"${db}" has no backups (RAILWAY-SETUP.md §2.1)`);
    plan.push({ db, volume, backup });
    console.log(`restore-drill: ${db} ← backup ${backup.id} from ${backup.createdAt}`);
  }
  if (!confirmed) {
    console.log(
      'restore-drill: dry run; pass --yes to restore (the drill environment’s data is replaced)',
    );
    process.exit(0);
  }

  const started = Date.now();
  const since = new Date(started);
  for (const { db, volume, backup } of plan) {
    const workflow = await restoreBackup(fetch, target.token, volume, backup.id);
    await waitForWorkflow(fetch, target.token, workflow, {
      timeoutMs: 45 * 60_000,
      pollMs: 15_000,
    });
    console.log(`restore-drill: ${db} restored (${minutes(Date.now() - started)})`);
  }
  // The databases redeploy onto the restored volumes; wait until they are up again.
  const ids = await serviceIds(fetch, target, DATABASES);
  for (const db of DATABASES)
    await waitForDeployment(fetch, target, ids[db] ?? '', {
      since,
      timeoutMs: 20 * 60_000,
      pollMs: 10_000,
    });
  const restored = Date.now();

  const smoke = spawnSync('pnpm', ['test:smoke'], {
    stdio: 'inherit',
    // The copy holds production's smoke account and its session: production mode, at the copy's URLs.
    env: { ...process.env, SMOKE_MODE: 'production' },
  });
  const passed = smoke.status === 0;
  const date = new Date(started).toISOString().slice(0, 10);
  console.log('\nFor docs/SECURITY-REVIEW.md § Restore drills:');
  console.log(
    `| ${date} | ${plan.map((p) => `${p.db} ${p.backup.createdAt}`).join('; ')} | ${minutes(restored - started)} | ${passed ? 'pass' : 'FAIL'} | ${minutes(Date.now() - started)} |`,
  );
  process.exit(passed ? 0 : 1);
} catch (e) {
  console.error(`restore-drill: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
