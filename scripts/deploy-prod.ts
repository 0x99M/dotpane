// `pnpm deploy:prod -- --yes`: the production release from the owner's machine (OQ-80). Runs every
// release gate on a fresh local stack, deploys the services whose image changed (egress, then
// api, then the rest in parallel, or one at a time with --one-at-a-time), smoke-tests production
// (G9) and rolls back if the smoke fails
// (scripts/lib/deploy.ts, scripts/lib/deploy-plan.ts).
//
// Needs: a clean `main` equal to origin/main; the Railway CLI signed in; Docker; k6 on PATH or
// K6_BIN (G7); ~/.config/dotpane/prod-deploy.json (mode 0600, docs/RAILWAY-SETUP.md §Deploying):
//   { "app":    { "projectId": "…", "environmentId": "…" },
//     "egress": { "projectId": "…", "environmentId": "…" },
//     "smoke":  { "appUrl": "https://app.dotpane.com", "usercontentUrl": "…", "egressUrl": "…",
//                 "email": "…", "session": "…", "token": "…" } }
// Optional: PW_TEST_CONNECT_WS_ENDPOINT, when the browsers run in the Playwright container
// (`pnpm e2e:browsers`, OQ-74). Without --yes it prints the plan and stops. `--smoke`
// (`pnpm smoke:prod`) runs only G9 against what is live. `--all` deploys every service, changed
// or not. `--one-at-a-time` deploys one service after another, for a connection too slow to upload
// several copies of the repository at once. `--drop-old-runtime` lets the pane runtime change
// without usercontent keeping the one live web uses (OQ-106; for a security fix in the SDK).
// `--quick` is the quick lane (OQ-164): G1–G4, G6 in Chromium and G9, refused for a release that
// changes what only a full release may ship (scripts/lib/release-lane.ts). What
// each service last got from this script is kept in .cache/deploy/live.json.
import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  CLI_TOKEN,
  cliFetch,
  deployProduction,
  type Railway,
  rollBackRecord,
  rollbackSummary,
  DOTPANE_SERVICES,
  gateSteps,
  type Run,
  spawnCapture,
} from './lib/deploy.ts';
import {
  type LiveState,
  planDeploy,
  SERVICE_PACKAGES,
  SERVICE_EXTRAS,
  UPLOAD_DROPS,
  uploadEmpties,
  uploadFate,
  wavesFor,
  type WorkspacePackage,
} from './lib/deploy-plan.ts';
import {
  handoverProblem,
  keptRuntimeId,
  LIVE_RUNTIME_PROBE,
  namedRuntime,
} from './lib/runtime-handover.ts';
import { browsersProblem, readWithRetries } from './lib/preflight.ts';
import { lastFullRelease, quickRefusal, releaseTag } from './lib/release-lane.ts';
import { type Gate, readStamp, writeStamp } from './lib/verify-stamp.ts';
import {
  buildLogTail,
  cancelSince,
  recordDeployments,
  rollback,
  serviceIds,
  type Target,
  waitForDeployment,
} from './lib/railway.ts';

const CONFIG_FILE = join(homedir(), '.config', 'dotpane', 'prod-deploy.json');
interface Config {
  app: { projectId: string; environmentId: string };
  egress: { projectId: string; environmentId: string };
  smoke: Record<'appUrl' | 'usercontentUrl' | 'egressUrl' | 'email' | 'session' | 'token', string>;
}

/** The problems with the config file, by path; values are never echoed (session is a secret). */
function check(raw: unknown): string[] {
  const problems: string[] = [];
  const obj = (v: unknown): Record<string, unknown> =>
    typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
  const root = obj(raw);
  for (const part of ['app', 'egress'] as const)
    for (const key of ['projectId', 'environmentId']) {
      const v = obj(root[part])[key];
      if (typeof v !== 'string' || !/^[0-9a-f-]{36}$/.test(v))
        problems.push(`${part}.${key} must be a Railway id`);
    }
  const smoke = obj(root['smoke']);
  for (const key of ['appUrl', 'usercontentUrl', 'egressUrl']) {
    const v = smoke[key];
    if (typeof v !== 'string' || !URL.canParse(v) || new URL(v).protocol !== 'https:')
      problems.push(`smoke.${key} must be an https URL`);
  }
  if (typeof smoke['email'] !== 'string' || !/^[^@\s]+@[^@\s]+$/.test(smoke['email']))
    problems.push('smoke.email must be an address');
  if (typeof smoke['session'] !== 'string') problems.push('smoke.session must be a string');
  if (typeof smoke['token'] !== 'string' || smoke['token'] === '')
    problems.push('smoke.token is empty');
  return problems;
}

function fail(message: string): never {
  console.error(`deploy:prod: ${message}`);
  process.exit(2);
}

function out(command: string, args: string[]): string {
  const r = spawnSync(command, args, { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
}

const run: Run = (command, args, env, logFile, timeoutMs) =>
  new Promise((resolve) => {
    const fd = logFile === undefined ? undefined : openSync(logFile, 'w', 0o600);
    // OQ-159: a gate runs within a memory limit (scripts/budget.ts), so a step that grows too far
    // is what stops, not the owner's desktop. `pnpm verify` sets one for each of its own steps.
    const limited = command === 'pnpm' && args[0] !== 'verify';
    const child = spawn(
      limited ? process.execPath : command,
      [...(limited ? ['scripts/budget.ts', command] : []), ...args],
      {
        stdio: fd === undefined ? 'inherit' : ['ignore', fd, fd],
        env: { ...process.env, ...env },
      },
    );
    // LR-09: a process that hangs is stopped at its limit.
    let timedOut = false;
    const timer =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            child.kill('SIGTERM');
          }, timeoutMs);
    const done = (raw: number) => {
      if (timer !== undefined) clearTimeout(timer);
      const code = timedOut ? 124 : raw;
      if (fd !== undefined) {
        closeSync(fd);
        // A failed build: show its end here, the whole log stays in the file.
        if (code !== 0)
          console.log(
            readFileSync(logFile ?? '', 'utf8')
              .split('\n')
              .slice(-40)
              .join('\n'),
          );
      }
      resolve(code);
    };
    child.on('error', () => {
      done(127);
    });
    child.on('close', (code) => {
      done(code ?? 1);
    });
  });

// --- What changed -------------------------------------------------------------------------------

const STATE_FILE = join(process.cwd(), '.cache', 'deploy', 'live.json');

function readState(): LiveState {
  if (!existsSync(STATE_FILE)) return {};
  try {
    const parsed = JSON.parse(readFileSync(STATE_FILE, 'utf8')) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return {};
    const state: LiveState = {};
    for (const [service, v] of Object.entries(parsed as Record<string, unknown>)) {
      const e = v as { commit?: unknown; deployment?: unknown };
      if (typeof e.commit === 'string' && typeof e.deployment === 'string')
        state[service] = { commit: e.commit, deployment: e.deployment };
    }
    return state;
  } catch {
    return {};
  }
}

/** The workspace packages (pnpm-workspace.yaml: apps/*, packages/*, tooling/*). */
function workspacePackages(): WorkspacePackage[] {
  const out: WorkspacePackage[] = [];
  for (const root of ['apps', 'packages', 'tooling'])
    for (const name of readdirSync(root)) {
      const file = join(root, name, 'package.json');
      if (!existsSync(file)) continue;
      const pkg = JSON.parse(readFileSync(file, 'utf8')) as {
        name: string;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })
        .filter(([, v]) => v.startsWith('workspace:'))
        .map(([k]) => k);
      out.push({ name: pkg.name, dir: `${root}/${name}`, deps });
    }
  return out;
}

function changedSince(commit: string): string[] | undefined {
  if (!/^[0-9a-f]{40}$/.test(commit)) return undefined;
  if (spawnSync('git', ['merge-base', '--is-ancestor', commit, 'HEAD']).status !== 0)
    return undefined;
  const r = spawnSync('git', ['diff', '--name-only', commit, 'HEAD'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split('\n').filter((l) => l !== '') : undefined;
}

// --- Preflight ----------------------------------------------------------------------------------

const approved = process.argv.includes('--yes');
const all = process.argv.includes('--all');
// `pnpm smoke:prod`: G9 against what is live, nothing built or deployed (after the first deploy,
// once the smoke account has signed in; RAILWAY-SETUP.md §6).
const smokeOnly = process.argv.includes('--smoke');
const oneAtATime = process.argv.includes('--one-at-a-time');
// Lets a deploy switch the pane runtime without keeping the one live web uses (OQ-106).
const dropOldRuntime = process.argv.includes('--drop-old-runtime');
// OQ-164: the quick lane (G1–G4, G6 in Chromium, G9), refused for what only a full release may ship.
const quick = process.argv.includes('--quick');
const FLAGS = ['--yes', '--smoke', '--all', '--one-at-a-time', '--drop-old-runtime', '--quick'];
// LR-82: `--rollback <record file>` puts production back on a record a deploy saved.
const rollbackAt = process.argv.indexOf('--rollback');
const rollbackFile = rollbackAt === -1 ? undefined : process.argv[rollbackAt + 1];
const unknown = process.argv
  .slice(2)
  .filter(
    (a, i, all) => ![...FLAGS, '--', '--rollback'].includes(a) && all[i - 1] !== '--rollback',
  );
if (unknown.length > 0) fail(`unknown argument ${unknown.join(' ')} (flags: ${FLAGS.join(', ')})`);

let mode: number;
try {
  mode = statSync(CONFIG_FILE).mode & 0o777;
} catch {
  fail(`${CONFIG_FILE} is missing (docs/RAILWAY-SETUP.md §Deploying)`);
}
if ((mode & 0o077) !== 0) fail(`${CONFIG_FILE} must be mode 0600`);
let raw: unknown;
try {
  raw = JSON.parse(readFileSync(CONFIG_FILE, 'utf8'));
} catch {
  fail(`${CONFIG_FILE} is not valid JSON`);
}
const problems = check(raw);
if (problems.length > 0) fail(`${CONFIG_FILE}: ${problems.join('; ')}`);
const config = raw as Config;
const NO_SESSION =
  'smoke.session is empty: sign in as the smoke account and copy __Host-dp_session (RAILWAY-SETUP.md §6)';
const smokeEnv = {
  SMOKE_APP_URL: config.smoke.appUrl,
  SMOKE_USERCONTENT_URL: config.smoke.usercontentUrl,
  SMOKE_EGRESS_URL: config.smoke.egressUrl,
  SMOKE_EMAIL: config.smoke.email,
  SMOKE_SESSION: config.smoke.session,
  SMOKE_TOKEN: config.smoke.token,
  SMOKE_RAILWAY_CLI: '1',
  RAILWAY_PROJECT_ID: config.app.projectId,
  RAILWAY_ENVIRONMENT_ID: config.app.environmentId,
};
const fetchViaCli = cliFetch(spawnCapture);
const app: Target = { token: CLI_TOKEN, ...config.app };
const egress: Target = { token: CLI_TOKEN, ...config.egress };
const railwayOps: Railway = {
  record: async (target, services) =>
    recordDeployments(fetchViaCli, target, await serviceIds(fetchViaCli, target, services)),
  wait: async (target, service, since) => {
    const ids = await serviceIds(fetchViaCli, target, [service]);
    return waitForDeployment(fetchViaCli, target, ids[service] ?? '', {
      since,
      timeoutMs: 15 * 60_000,
      pollMs: 10_000,
    });
  },
  rollback: (target, recorded) => rollback(fetchViaCli, target, recorded),
  cancelSince: async (target, service, since) => {
    const ids = await serviceIds(fetchViaCli, target, [service]);
    return cancelSince(fetchViaCli, target, ids[service] ?? '', since);
  },
  buildLog: (target, deploymentId) => buildLogTail(fetchViaCli, target, deploymentId),
};

if (rollbackFile !== undefined) {
  const saved = JSON.parse(readFileSync(rollbackFile, 'utf8')) as {
    commit?: string;
    app?: Record<string, string | null>;
    egress?: Record<string, string | null>;
  };
  if (saved.app === undefined || saved.egress === undefined)
    fail(`${rollbackFile} is not a deploy record (.cache/deploy/<time>-<commit>.json)`);
  console.log(`Rolling production back to the record of ${String(saved.commit).slice(0, 12)}`);
  if (!approved) {
    console.log('Nothing done. Run again with --yes to roll back.');
    process.exit(0);
  }
  const back = await rollBackRecord(
    {
      railway: railwayOps,
      log: (line) => {
        console.log(line);
      },
      now: () => new Date(),
      app,
      egress,
    },
    { app: saved.app, egress: saved.egress },
  );
  const stuck = Object.entries(back.notRolledBack);
  for (const [name, id] of stuck)
    console.error(`  NOT rolled back: ${name}; roll it back to deployment ${id} in Railway`);
  console.log(`rolled back: ${back.rolledBack.join(', ') || 'nothing (already there)'}`);
  process.exit(stuck.length === 0 ? 0 : 1);
}

if (smokeOnly) {
  if (config.smoke.session === '') fail(NO_SESSION);
  const code = await run('pnpm', ['test:smoke'], { SMOKE_MODE: 'production', ...smokeEnv });
  console.log(code === 0 ? '✔ production smoke passed' : '✖ production smoke failed');
  process.exit(code === 0 ? 0 : 1);
}

if (out('git', ['rev-parse', '--show-toplevel']) !== process.cwd())
  fail('run from the repository root (railway up uploads the current directory)');
if (out('git', ['branch', '--show-current']) !== 'main') fail('deploy from main');
if (out('git', ['status', '--porcelain']) !== '') fail('the working tree is not clean');
spawnSync('git', ['fetch', '--quiet', 'origin', 'main'], { stdio: 'inherit' });
const head = out('git', ['rev-parse', 'HEAD']);
if (head === '' || head !== out('git', ['rev-parse', 'origin/main']))
  fail('HEAD is not origin/main: push first, then deploy what is on main');
if (spawnSync('railway', ['whoami'], { stdio: 'ignore' }).status !== 0)
  fail('the Railway CLI is not signed in (railway login)');
// LR-29: production has run every migration of the last release; none may change or go.
const lastRelease = out('git', [
  'describe',
  '--tags',
  '--abbrev=0',
  '--match',
  'release-*',
  'HEAD',
]);
if (lastRelease !== '') {
  const changed = out('git', [
    'diff',
    '--name-status',
    lastRelease,
    'HEAD',
    '--',
    'packages/db/migrations',
  ])
    .split('\n')
    .filter((l) => l !== '' && !l.startsWith('A\t') && l.endsWith('.sql'));
  if (changed.length > 0)
    fail(
      `migrations production already ran changed since ${lastRelease}: ${changed.join(', ')}. Add a new migration instead.`,
    );
}
if (process.env['K6_BIN'] === undefined && out('sh', ['-c', 'command -v k6']) === '')
  fail('k6 is needed for G7: install k6 v1.8.2 or set K6_BIN');
// OQ-164: a quick release only for what it may ship, and within a week of a full one.
if (quick) {
  const changed =
    lastRelease === ''
      ? []
      : out('git', ['diff', '--name-only', lastRelease, 'HEAD'])
          .split('\n')
          .filter((f) => f !== '');
  const tags = out('git', [
    'for-each-ref',
    '--format=%(refname:short) %(creatordate:iso-strict)',
    'refs/tags/release-*',
  ])
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => {
      const [name = '', at = ''] = l.split(' ');
      return { name, at: new Date(at) };
    });
  const refused = quickRefusal({ changed, lastFull: lastFullRelease(tags), now: new Date() });
  if (refused !== undefined) fail(`--quick refused: ${refused}`);
}
// The browsers the gates were told to use must answer now, not when the first browser test
// fails to connect long into the run (2026-12-08).
const browsersMissing = await browsersProblem(process.env['PW_TEST_CONNECT_WS_ENDPOINT']);
if (browsersMissing !== undefined) fail(browsersMissing);

// OQ-106: usercontent must keep the runtime live web names, or panes fail for web from before the
// deploy (minutes while web deploys, and tabs until they reload).
if (!dropOldRuntime) {
  if ((await run('pnpm', ['--filter', '@dotpane/sdk', 'build'], {})) !== 0)
    fail('could not build the pane runtime');
  const next = (
    JSON.parse(readFileSync('packages/sdk/dist/runtime/runtime.json', 'utf8')) as {
      buildId: string;
    }
  ).buildId;
  // Read three times, 5 s apart: one failed read ended a run before its gates (2026-12-08).
  const live = await readWithRetries(async () => {
    const res = await fetch(new URL(LIVE_RUNTIME_PROBE, config.smoke.appUrl), {
      redirect: 'error',
    });
    return res.ok ? namedRuntime(await res.text())?.id : undefined;
  });
  const problem = handoverProblem({ live, next, kept: keptRuntimeId() });
  if (problem !== undefined) fail(problem);
  console.log(
    live === next
      ? `  runtime ${next}: unchanged`
      : `  runtime ${live ?? ''} → ${next}: usercontent keeps ${live ?? ''} for web from before`,
  );
}

const browserEnv: Record<string, string> = {};
const ws = process.env['PW_TEST_CONNECT_WS_ENDPOINT'];
if (ws !== undefined && ws !== '') browserEnv['PW_TEST_CONNECT_WS_ENDPOINT'] = ws;

// The smoke session can only exist once the app is live, so it may be empty on the very first
// deploy alone. Its smoke then fails on the session cases with nothing to roll back to, and
// `pnpm smoke:prod` runs G9 after the sign-in.
if (config.smoke.session === '') {
  const live = await recordDeployments(
    fetchViaCli,
    app,
    await serviceIds(fetchViaCli, app, DOTPANE_SERVICES),
  );
  if (Object.values(live).some((d) => d !== null)) fail(NO_SESSION);
  console.log('  first deploy: no smoke session yet, so G9 will fail on its session cases');
}

const gitDir = resolve(out('git', ['rev-parse', '--git-common-dir']));
const verified = readStamp(gitDir, head, process.version, new Date());
// LR-09: G5, G6 and G7 that passed on this commit in an earlier run (the same record as verify's).
const gatesPassed: Partial<Record<Gate, string>> = {};
for (const gate of ['G5', 'G6', 'G7'] as const) {
  const stamp = readStamp(gitDir, head, process.version, new Date(), gate);
  if (stamp !== null) gatesPassed[gate] = stamp.at;
}
console.log(
  `deploy:prod ${head.slice(0, 12)} → production${quick ? ' (quick release, OQ-164)' : ''}`,
);
if (verified !== null)
  console.log(
    `  G1–G4: pnpm verify passed on this commit at ${verified.at}, so it isn't run again`,
  );
console.log(
  `  gates: ${gateSteps(browserEnv, verified, gatesPassed, quick ? 'quick' : 'full')
    .filter((s) => s.label.startsWith('G'))
    .map((s) => s.label)
    .join(' · ')}`,
);
const packages = workspacePackages();
const plan = (live: Record<string, string | null>) =>
  planDeploy({
    services: Object.keys(SERVICE_PACKAGES),
    live,
    state: readState(),
    changedSince,
    packages,
    all,
  });
const preview = plan({
  ...(await recordDeployments(
    fetchViaCli,
    egress,
    await serviceIds(fetchViaCli, egress, ['egress']),
  )),
  ...(await recordDeployments(
    fetchViaCli,
    app,
    await serviceIds(fetchViaCli, app, DOTPANE_SERVICES),
  )),
});
console.log(
  `  then: ${
    wavesFor(preview.deploy, oneAtATime)
      .map((w) => w.join(' + '))
      .join(' → ') || 'nothing to deploy'
  } · G9 smoke · rollback if it fails`,
);
for (const s of preview.deploy) console.log(`    ${s}: ${preview.reasons[s] ?? ''}`);
for (const u of preview.unchanged)
  console.log(`    ${u.service}: unchanged since ${u.commit.slice(0, 12)}, kept`);
console.log('  (the plan is made again after the gates, from what is live then)');
if (!approved) {
  console.log('Nothing done. Run again with --yes to deploy.');
  process.exit(0);
}
// The cheap part of G1 first: files Prettier would change stop the run now, not after the
// minutes of ESLint before it in `pnpm lint` (2026-12-08). Not again on a commit verify passed.
if (verified === null) {
  console.log('▶ preflight: prettier --check .');
  if ((await run('pnpm', ['exec', 'prettier', '--check', '.'], {})) !== 0)
    fail(
      'Prettier would change the files listed above: run `pnpm exec prettier --write` on them, commit, push, then deploy',
    );
}

// --- Deploy -------------------------------------------------------------------------------------

const stateDir = join(process.cwd(), '.cache', 'deploy');
const stamp = new Date().toISOString().replaceAll(':', '-');

/**
 * LR-10: what `railway up` sends for a service: the gated commit itself (git archive, so nothing
 * uncommitted can ride along), without the docs and tests, and with the workspace packages its
 * image isn't built from emptied but for their package.json. Services that need the same
 * packages share one folder. The folders live outside the repository and go when the script ends.
 */
const uploads = new Map<string, string>();

// LR-09: the first Ctrl-C stops the deploy before its next step and rolls back what this run
// deployed (the step running gets the signal too and fails); a second one quits at once.
let interrupted = false;
process.on('SIGINT', () => {
  if (interrupted) process.exit(130);
  interrupted = true;
  console.error(
    '\n✖ Ctrl-C: stopping before the next step, then rolling back what this run deployed (Ctrl-C again to quit now)',
  );
});
process.on('exit', () => {
  for (const dir of uploads.values()) rmSync(dir, { recursive: true, force: true });
});
function uploadFolder(service: string): string {
  const empties = uploadEmpties(service, packages);
  // What is kept inside an emptied package differs by service (SERVICE_EXTRAS), so services
  // share a folder only when both lists are the same.
  const key = `${empties.join(',')}|${(SERVICE_EXTRAS[service] ?? []).join(',')}`;
  const known = uploads.get(key);
  if (known !== undefined) return known;
  const dir = mkdtempSync(join(tmpdir(), 'dotpane-upload-'));
  uploads.set(key, dir);
  const tar = join(dir, '.commit.tar');
  if (
    spawnSync('git', ['archive', '--output', tar, head]).status !== 0 ||
    spawnSync('tar', ['-xf', tar, '-C', dir]).status !== 0
  )
    throw new Error(`could not stage ${head.slice(0, 12)} for ${service}`);
  rmSync(tar);
  for (const top of UPLOAD_DROPS) rmSync(join(dir, top), { recursive: true, force: true });
  const empty = (pkg: string, folder: string): void => {
    for (const entry of readdirSync(join(dir, folder))) {
      const path = `${folder}/${entry}`;
      const fate = uploadFate(service, pkg, path);
      if (fate === 'descend') empty(pkg, path);
      else if (fate === 'remove') rmSync(join(dir, path), { recursive: true, force: true });
    }
  };
  for (const pkg of empties) empty(pkg, pkg);
  return dir;
}

const result = await deployProduction({
  run,
  log: (line) => {
    console.log(line);
  },
  now: () => new Date(),
  app,
  egress,
  browserEnv,
  verified,
  smokeEnv,
  saveRecord: (record) => {
    mkdirSync(stateDir, { recursive: true });
    const file = join(stateDir, `${stamp}-${head.slice(0, 12)}.json`);
    writeFileSync(file, `${JSON.stringify({ commit: head, ...record }, null, 2)}\n`, {
      mode: 0o600,
    });
    console.log(`  recorded in ${file}`);
  },
  plan,
  logFile: (service) => join(stateDir, `${stamp}-${service}.log`),
  oneAtATime,
  // LR-81: the folder must still be exactly the commit the gates passed.
  stage: uploadFolder,
  aborted: () => interrupted,
  gatesPassed,
  lane: quick ? 'quick' : 'full',
  gatePassed: (gate) => {
    writeStamp(gitDir, { commit: head, node: process.version, at: new Date().toISOString() }, gate);
  },
  sourceProblem: () => {
    if (out('git', ['rev-parse', 'HEAD']) !== head)
      return `HEAD moved from ${head.slice(0, 12)} during the deploy`;
    if (out('git', ['status', '--porcelain']) !== '')
      return 'the working tree changed during the deploy (git status is not clean)';
    return undefined;
  },
  saveState: (deployed) => {
    const state = readState();
    for (const [service, deployment] of Object.entries(deployed))
      state[service] = { commit: head, deployment };
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  },
  railway: railwayOps,
});

if (result.ok) {
  console.log(`✔ ${head.slice(0, 12)} is live in production; G9 smoke passed`);
  // LR-29: each release is tagged, so the next deploy knows which migrations production ran.
  // OQ-164: a quick release's tag ends in -quick, so the next --quick finds the last full one.
  const tag = releaseTag(new Date(), head, quick);
  if (
    spawnSync('git', ['tag', '-a', tag, '-m', `Production release ${head}`, head]).status === 0 &&
    spawnSync('git', ['push', '--quiet', 'origin', tag]).status === 0
  )
    console.log(`  tagged ${tag}`);
  else console.error(`  could not tag ${tag}: tag and push it by hand (git tag -a ${tag} ${head})`);
} else {
  console.error(`✖ stopped at ${result.stage}: ${result.detail}`);
  const stuck = Object.entries(result.notRolledBack);
  if (result.stage !== 'gates') console.error(rollbackSummary(result));
  for (const [name, id] of stuck)
    console.error(`  NOT rolled back: ${name}; roll it back to deployment ${id} in Railway`);
  process.exit(1);
}
