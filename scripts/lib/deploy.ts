// The production deploy from the owner's machine (`pnpm deploy:prod`, scripts/deploy-prod.ts).
// GitHub Actions is off for this repository (OQ-80), so this does what deploy.yml's production
// path did: every release gate, then record → deploy in waves → smoke (G9) → roll back on a
// failed smoke. Only the services whose image changed are deployed (scripts/lib/deploy-plan.ts). There are no switches to skip a gate (TC-STA-008); the only flag is the owner's
// approval. Railway calls go through the signed-in Railway CLI, so no token is read or stored.
import { spawn } from 'node:child_process';

import { type Plan, wavesFor } from './deploy-plan.ts';
import { type Fetch, RollbackError, type Target } from './railway.ts';
import type { Gate, VerifyStamp } from './verify-stamp.ts';

/**
 * Runs a command; resolves to its exit code. Output is inherited, or written to `logFile` when
 * given (deploys that run in parallel would otherwise interleave their build logs).
 */
export type Run = (
  command: string,
  args: readonly string[],
  env?: Record<string, string>,
  logFile?: string,
  /** LR-09: past this the process is stopped and the run counts as failed (exit 124). */
  timeoutMs?: number,
) => Promise<number>;

/** LR-09: an upload that takes longer than this has hung (its log stream lost). */
export const UPLOAD_TIMEOUT_MS = 10 * 60_000;

/** Runs a command and captures stdout (stdin optional). */
export type Capture = (
  command: string,
  args: readonly string[],
  stdin?: string,
) => Promise<{ code: number; stdout: string }>;

/** LR-09: a Railway API call (`railway api`) that hasn't answered by then has hung. */
export const API_CALL_TIMEOUT_MS = 60_000;

/**
 * Capture over child_process (stderr passes through to the terminal). LR-09: a command still
 * running after `timeoutMs` is killed and counts as failed (exit 124), so a hung API call can't
 * hold the deploy; the callers read again or treat it as an error.
 */
export function spawnCaptureWithin(timeoutMs: number): Capture {
  return (command, args, stdin) =>
    new Promise((resolve) => {
      const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] });
      let stdout = '';
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, timeoutMs);
      child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
      child.on('error', () => {
        clearTimeout(timer);
        resolve({ code: 127, stdout: '' });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve(timedOut ? { code: 124, stdout: '' } : { code: code ?? 1, stdout });
      });
      child.stdin.end(stdin ?? '');
    });
}

export const spawnCapture: Capture = spawnCaptureWithin(API_CALL_TIMEOUT_MS);

/** Placeholder token for graphql(): `railway api` authenticates with the CLI's own login. */
export const CLI_TOKEN = { account: 'railway-cli' } as const;

/** A Fetch for scripts/lib/railway.ts that sends each GraphQL request through `railway api`. */
export function cliFetch(capture: Capture): Fetch {
  return async (_url, init) => {
    const { query, variables } = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
      query: string;
      variables?: Record<string, unknown>;
    };
    const out = await capture(
      'railway',
      ['api', '--variables', '@-', query],
      JSON.stringify(variables ?? {}),
    );
    // `railway api` prints the GraphQL response, errors included; graphql() reads `errors`.
    try {
      JSON.parse(out.stdout);
    } catch {
      return new Response('', { status: 502 });
    }
    return new Response(out.stdout, {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

/** Services in the dotpane project (deploy order and waves: deploy-plan.ts WAVES). */
export const DOTPANE_SERVICES = [
  'api',
  'usercontent',
  'web',
  'jobs-cleanup',
  'jobs-rollup',
  'jobs-referrals',
];

export interface Step {
  /** Shown before the step runs. */
  label: string;
  command: string;
  args: readonly string[];
  env?: Record<string, string>;
  timeoutMs?: number;
  /** LR-09: the gate this step finishes; once it passes, the gate stands passed for the commit. */
  completes?: Gate;
}

const compose = (...args: string[]): Step['args'] => ['compose', ...args];
const KMS = ['infisical-postgres', 'infisical-redis', 'infisical'];
const COMPOSE_DOWN = compose(
  '--profile',
  'kms',
  '--profile',
  'e2e',
  'down',
  '--volumes',
  '--remove-orphans',
);

/**
 * The release gates (TESTING §Release gates G1–G7), each on a fresh local stack. G8 (staging
 * smoke) has no environment to run in (OQ-80); G9 runs after the deploy. `verified` is the
 * record of a `pnpm verify` that passed on this very commit (verify-stamp.ts): G1–G4 then
 * stand passed and are not run a second time. LR-09: `passed` holds the same kind of record for
 * G5, G6 and G7, left by an earlier deploy run of this commit that failed after them.
 */
export function gateSteps(
  browserEnv: Record<string, string>,
  verified: VerifyStamp | null = null,
  passed: Partial<Record<Gate, string>> = {},
  lane: 'full' | 'quick' = 'full',
): Step[] {
  const g5: Step[] = [
    {
      label: 'G5 start Infisical',
      command: 'docker',
      args: compose(
        '--profile',
        'kms',
        'up',
        '--detach',
        '--wait',
        '--wait-timeout',
        '300',
        ...KMS,
      ),
    },
    { label: 'G5 pnpm test:kms', command: 'pnpm', args: ['test:kms'] },
    { label: 'G5 stop Infisical', command: 'docker', args: COMPOSE_DOWN, completes: 'G5' },
  ];
  const g6: Step[] = [
    { label: 'G6 start the e2e stack', command: 'pnpm', args: ['e2e:up'] },
    {
      label: 'G6 pnpm test:e2e (Chromium, Firefox, WebKit)',
      command: 'pnpm',
      args: ['test:e2e'],
      env: { CI: 'true', ...browserEnv },
    },
    {
      label: 'G6 pnpm test:e2e:perf',
      command: 'pnpm',
      args: ['test:e2e:perf'],
      env: { CI: 'true', ...browserEnv },
    },
    // Not `pnpm e2e:down`: that also removes the Playwright browser container, which G9 still
    // needs when the browsers run there (PW_TEST_CONNECT_WS_ENDPOINT, OQ-74).
    { label: 'G6 stop the e2e stack', command: 'docker', args: COMPOSE_DOWN, completes: 'G6' },
  ];
  const g7: Step[] = [
    {
      label: 'G7 start Postgres and Redis',
      command: 'docker',
      args: compose('up', '--detach', '--wait', '--wait-timeout', '300', 'postgres', 'redis'),
    },
    { label: 'G7 pnpm test:load', command: 'pnpm', args: ['test:load'] },
    { label: 'G7 stop Postgres and Redis', command: 'docker', args: COMPOSE_DOWN, completes: 'G7' },
  ];
  const verify: Step[] =
    verified === null ? [{ label: 'G1–G4 pnpm verify', command: 'pnpm', args: ['verify'] }] : [];
  // OQ-164: the quick lane's G6 is Chromium alone and isn't recorded as G6 passing, so a full
  // release on the same commit still runs all three browsers. No G5, perf or G7.
  if (lane === 'quick')
    return [
      { label: 'clean local stack', command: 'docker', args: COMPOSE_DOWN },
      ...verify,
      { label: 'G6 start the e2e stack', command: 'pnpm', args: ['e2e:up'] },
      {
        label: 'G6 pnpm test:e2e (Chromium; quick release)',
        command: 'pnpm',
        args: ['test:e2e', '--project', 'chromium'],
        env: { CI: 'true', ...browserEnv },
      },
      { label: 'G6 stop the e2e stack', command: 'docker', args: COMPOSE_DOWN },
    ];
  return [
    { label: 'clean local stack', command: 'docker', args: COMPOSE_DOWN },
    ...verify,
    ...(passed.G5 === undefined ? g5 : []),
    ...(passed.G6 === undefined ? g6 : []),
    ...(passed.G7 === undefined ? g7 : []),
  ];
}

export interface Railway {
  /** Each service's latest successful deployment (null: never deployed). */
  record(target: Target, services: readonly string[]): Promise<Record<string, string | null>>;
  /** Waits for the newest deployment since `since` to succeed; throws otherwise. */
  wait(target: Target, service: string, since: Date): Promise<string>;
  /**
   * Redeploys the recorded deployments; returns the services rolled back. Throws RollbackError
   * (railway.ts) when some services could not be.
   */
  rollback(target: Target, recorded: Record<string, string | null>): Promise<string[]>;
  /**
   * LR-09: cancels the service's deployments since `since` still building or deploying (one
   * started by an upload that timed out); returns their ids.
   */
  cancelSince?(target: Target, service: string, since: Date): Promise<string[]>;
  /** LR-09: the end of a deployment's build log, shown when it failed (uploads are detached). */
  buildLog?(target: Target, deploymentId: string): Promise<string[]>;
}

/** Cancels what an upload may have started; never fails the deploy itself. */
async function cancelStarted(
  deps: Pick<DeployDeps, 'railway' | 'log'>,
  target: Target,
  service: string,
  since: Date,
): Promise<void> {
  if (deps.railway.cancelSince === undefined) return;
  try {
    const ids = await deps.railway.cancelSince(target, service, since);
    for (const id of ids) deps.log(`  ${service}: cancelled deployment ${id}, still building`);
  } catch (e) {
    deps.log(
      `  ${service}: could not check for a deployment still building (${e instanceof Error ? e.message : String(e)}); check it in Railway`,
    );
  }
}

/** Prints the end of a failed deployment's build log, when the error names the deployment. */
async function showBuildLog(deps: DeployDeps, target: Target, service: string, error: unknown) {
  const id =
    typeof error === 'object' && error !== null && 'deploymentId' in error
      ? String(error.deploymentId)
      : undefined;
  if (id === undefined || deps.railway.buildLog === undefined) return;
  try {
    const lines = await deps.railway.buildLog(target, id);
    deps.log(`  ${service}: the end of the build log of ${id}:`);
    for (const line of lines) deps.log(`    | ${line}`);
  } catch {
    deps.log(`  ${service}: the build log of ${id} could not be read; see it in Railway`);
  }
}

export interface DeployDeps {
  run: Run;
  railway: Railway;
  log: (line: string) => void;
  now: () => Date;
  app: Target;
  egress: Target;
  /** A `pnpm verify` that passed on the commit being deployed (verify-stamp.ts), or null. */
  verified: VerifyStamp | null;
  /** LR-09: when G5, G6 or G7 passed on this commit within the record's age, if they did. */
  gatesPassed?: Partial<Record<Gate, string>>;
  /** OQ-164: which gates run; the full lane when not given. */
  lane?: 'full' | 'quick';
  /** LR-09: called when a gate passes, to leave its record for a later run of this commit. */
  gatePassed?: (gate: Gate) => void;
  /**
   * LR-09: true once the owner pressed Ctrl-C. The deploy stops before its next step, and what
   * this run deployed goes back to the record, instead of the script dying half-way.
   */
  aborted?: () => boolean;
  /** Environment for `pnpm test:smoke` (SMOKE_*), never logged. */
  smokeEnv: Record<string, string>;
  /**
   * For the browser gates: PW_TEST_CONNECT_WS_ENDPOINT when the browsers run in the Playwright
   * container (OQ-74).
   */
  browserEnv: Record<string, string>;
  /** Called with the record before anything is deployed (kept for a manual rollback). */
  saveRecord: (record: {
    app: Record<string, string | null>;
    egress: Record<string, string | null>;
  }) => void;
  /** Which services to deploy, given every service's live deployment (deploy-plan.ts). */
  plan: (live: Record<string, string | null>) => Plan;
  /** Where a service's `railway up` output goes. */
  logFile: (service: string) => string;
  /** Called after G9 passes with each deployed service's new deployment. */
  saveState: (deployed: Record<string, string>) => void;
  /** Deploy one service after another instead of a wave in parallel (`--one-at-a-time`). */
  oneAtATime?: boolean;
  /**
   * LR-81: `railway up` uploads the folder as it is, not the commit the gates passed. Called after
   * the gates and before each wave: why the folder is no longer that commit (HEAD moved, a file
   * changed), or undefined when it still is.
   */
  sourceProblem?: () => string | undefined;
  /**
   * LR-10: a folder holding exactly the gated commit with only what the service's image is built
   * from (deploy-plan.ts uploadEmpties); `railway up` uploads it instead of the working tree.
   * Without it, the working tree is uploaded.
   */
  stage?: (service: string) => string;
}

export type DeployResult =
  | { ok: true }
  | {
      ok: false;
      stage: 'gates' | 'deploy' | 'smoke';
      detail: string;
      rolledBack: string[];
      /** Services the rollback could not move, each with its recorded deployment to go back to. */
      notRolledBack: Record<string, string>;
      /** Services this run touched that had no deployment before it (a first deploy). */
      firstDeploy: string[];
    };

interface RollbackResult {
  rolledBack: string[];
  notRolledBack: Record<string, string>;
  firstDeploy: string[];
}

/** The line that says where production is after a failed deploy. */
export function rollbackSummary(result: RollbackResult): string {
  if (result.rolledBack.length > 0) return `  rolled back: ${result.rolledBack.join(', ')}`;
  if (Object.keys(result.notRolledBack).length > 0) return '  nothing was rolled back';
  if (result.firstDeploy.length > 0)
    return `  nothing to roll back to (first deploy of ${result.firstDeploy.join(', ')}): check the services in Railway`;
  return '  production is unchanged: every service is still on its recorded deployment';
}

async function step(deps: DeployDeps, s: Step, logFile?: string): Promise<boolean> {
  deps.log(`▶ ${s.label}`);
  const code = await deps.run(s.command, s.args, s.env, logFile, s.timeoutMs);
  if (code !== 0) deps.log(`✖ ${s.label} (exit ${String(code)})`);
  return code === 0;
}

function up(target: Target, service: string, folder?: string): Step {
  return {
    label: `railway up ${service}`,
    command: 'railway',
    // LR-09: --detach returns once uploaded, so a lost log stream can't hold the deploy; the
    // deployment's own status (railway.wait) says whether the build went live.
    timeoutMs: UPLOAD_TIMEOUT_MS,
    args: [
      'up',
      ...(folder === undefined ? [] : [folder, '--path-as-root']),
      '--detach',
      '--service',
      service,
      '--environment',
      target.environmentId,
      '--project',
      target.projectId,
    ],
  };
}

const smoke = (deps: DeployDeps, label: string): Step => ({
  label,
  command: 'pnpm',
  args: ['test:smoke'],
  env: { SMOKE_MODE: 'production', ...deps.smokeEnv },
});

export async function deployProduction(deps: DeployDeps): Promise<DeployResult> {
  if (deps.verified !== null)
    deps.log(
      `✔ G1–G4 pnpm verify passed on ${deps.verified.commit.slice(0, 12)} at ${deps.verified.at} (Node ${deps.verified.node}); not run again`,
    );
  for (const [gate, at] of Object.entries(deps.gatesPassed ?? {}))
    deps.log(`✔ ${gate} passed on this commit at ${at}; not run again`);
  for (const s of gateSteps(deps.browserEnv, deps.verified, deps.gatesPassed, deps.lane))
    if (deps.aborted?.() === true || !(await step(deps, s))) {
      // Leave no half-started stack behind; the gate result stands either way.
      await deps.run('docker', COMPOSE_DOWN);
      return {
        ok: false,
        stage: 'gates',
        detail: s.label,
        rolledBack: [],
        notRolledBack: {},
        firstDeploy: [],
      };
    } else if (s.completes !== undefined) deps.gatePassed?.(s.completes);

  const moved = deps.sourceProblem?.();
  if (moved !== undefined)
    return {
      ok: false,
      stage: 'gates',
      detail: moved,
      rolledBack: [],
      notRolledBack: {},
      firstDeploy: [],
    };

  deps.log('▶ record the current production deployments');
  const record = {
    app: await deps.railway.record(deps.app, DOTPANE_SERVICES),
    egress: await deps.railway.record(deps.egress, ['egress']),
  };
  deps.saveRecord(record);

  const plan = deps.plan({ ...record.egress, ...record.app });
  for (const s of plan.deploy) deps.log(`  deploy ${s}: ${plan.reasons[s] ?? ''}`);
  for (const u of plan.unchanged)
    deps.log(`  keep ${u.service}: unchanged since ${u.commit.slice(0, 12)}`);
  if (plan.deploy.length === 0) deps.log('  nothing to deploy: no image changed');

  const deployed: Record<string, string> = {};
  const attempted: string[] = [];
  /** LR-09: deployments made since this moment and still building are this run's. */
  const started = deps.now();
  const stopped = async (): Promise<DeployResult> => {
    deps.log('✖ stopped by Ctrl-C');
    return {
      ok: false,
      stage: 'deploy',
      detail: 'stopped by Ctrl-C',
      ...(await rollBack(deps, record, attempted, started)),
    };
  };
  for (const wave of wavesFor(plan.deploy, deps.oneAtATime)) {
    if (deps.aborted?.() === true) return stopped();
    const changed = deps.sourceProblem?.();
    if (changed !== undefined) {
      deps.log(`✖ ${changed}`);
      return {
        ok: false,
        stage: 'deploy',
        detail: changed,
        ...(await rollBack(deps, record, attempted, started)),
      };
    }
    attempted.push(...wave);
    const failures = (
      await Promise.all(
        wave.map(async (service): Promise<string | undefined> => {
          const target = service === 'egress' ? deps.egress : deps.app;
          const since = deps.now();
          deps.log(`  ${service}: build log in ${deps.logFile(service)}`);
          // LR-10: one failed upload is tried again before the release is rolled back, and only
          // what the service is built from is uploaded.
          const folder = deps.stage?.(service);
          // LR-09: an upload that failed or timed out may still have started a deployment; it
          // is cancelled before the retry, and again before the release is rolled back.
          let uploaded = await step(deps, up(target, service, folder), deps.logFile(service));
          if (!uploaded) {
            await cancelStarted(deps, target, service, since);
            uploaded = await step(deps, up(target, service, folder), deps.logFile(service));
          }
          if (!uploaded) {
            await cancelStarted(deps, target, service, since);
            return `railway up ${service}`;
          }
          try {
            deployed[service] = await deps.railway.wait(target, service, since);
            deps.log(`  ${service}: deployed ${deployed[service]}`);
            return undefined;
          } catch (e) {
            await showBuildLog(deps, target, service, e);
            return `${service}: ${e instanceof Error ? e.message : String(e)}`;
          }
        }),
      )
    ).filter((f) => f !== undefined);
    if (failures.length > 0) {
      // A failed deployment leaves Railway on the previous one; services already deployed in
      // this run go back too, so production stays on one consistent release.
      for (const f of failures) deps.log(`✖ ${f}`);
      return {
        ok: false,
        stage: 'deploy',
        detail: failures.join('; '),
        ...(await rollBack(deps, record, attempted, started)),
      };
    }
  }

  if (deps.aborted?.() === true) return stopped();
  if (await step(deps, smoke(deps, 'G9 production smoke'))) {
    deps.saveState(deployed);
    return { ok: true };
  }
  const back = await rollBack(deps, record, attempted, started);
  if (back.rolledBack.length > 0) await step(deps, smoke(deps, 'smoke the rolled-back production'));
  return { ok: false, stage: 'smoke', detail: 'G9 production smoke', ...back };
}

/**
 * Rolls the services this run deployed (or tried to) back to their recorded deployments. A
 * service Railway won't roll back doesn't stop the rest, and it is reported with the deployment
 * to return it to by hand, so production is never left half-rolled-back without saying so.
 */
/** LR-82: what a rollback needs, so `deploy:prod -- --rollback <record>` can run one by hand. */
export type RollbackDeps = Pick<DeployDeps, 'railway' | 'log' | 'now' | 'app' | 'egress'>;

/** Rolls every service in `record` back to it, checked and waited for (LR-82). */
export function rollBackRecord(
  deps: RollbackDeps,
  record: { app: Record<string, string | null>; egress: Record<string, string | null> },
): Promise<RollbackResult> {
  return rollBack(deps, record, [...Object.keys(record.egress), ...Object.keys(record.app)]);
}

async function rollBack(
  deps: RollbackDeps,
  record: { app: Record<string, string | null>; egress: Record<string, string | null> },
  attempted: readonly string[],
  /** LR-09: when this run started deploying; its deployments still building are cancelled. */
  since?: Date,
): Promise<RollbackResult> {
  deps.log('▶ roll back to the recorded deployments');
  if (since !== undefined)
    for (const name of attempted)
      await cancelStarted(deps, name === 'egress' ? deps.egress : deps.app, name, since);
  const only = (r: Record<string, string | null>) =>
    Object.fromEntries(Object.entries(r).filter(([name]) => attempted.includes(name)));
  const rolledBack: string[] = [];
  const notRolledBack: Record<string, string> = {};
  // LR-82: the reverse of the deploy order (the app's services, newest wave first, then egress);
  // a service still on its recorded deployment is left alone; each rollback is waited for.
  for (const [target, all] of [
    [deps.app, only(record.app)],
    [deps.egress, only(record.egress)],
  ] as const) {
    const names = Object.keys(all).reverse();
    if (names.length === 0) continue;
    const live = await deps.railway
      .record(target, names)
      .catch((): Record<string, string | null> => ({}));
    const recorded = Object.fromEntries(
      names.filter((n) => all[n] !== null && live[n] !== all[n]).map((n) => [n, all[n] ?? null]),
    );
    for (const n of names)
      if (all[n] !== null && live[n] === all[n])
        deps.log(`  ${n}: still on ${String(all[n])}, kept`);
    if (Object.keys(recorded).length === 0) continue;
    const since = deps.now();
    let done: string[] = [];
    let failed: Record<string, string> = {};
    try {
      done = await deps.railway.rollback(target, recorded);
    } catch (error) {
      if (error instanceof RollbackError) {
        done = error.done;
        failed = error.failed;
      } else
        failed = Object.fromEntries(
          Object.keys(recorded).map((n) => [
            n,
            error instanceof Error ? error.message : String(error),
          ]),
        );
    }
    for (const name of done) {
      try {
        await deps.railway.wait(target, name, since);
        rolledBack.push(name);
        deps.log(`  ${name}: back on ${String(recorded[name])}`);
      } catch (e) {
        failed[name] = `the rollback didn't go live: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    for (const [name, why] of Object.entries(failed)) {
      const id = recorded[name];
      if (id === null || id === undefined) continue;
      notRolledBack[name] = id;
      deps.log(`✖ ${name} was not rolled back (${why}): redeploy ${id} in Railway`);
    }
  }
  const never = [...Object.entries(only(record.egress)), ...Object.entries(only(record.app))]
    .filter(([, id]) => id === null)
    .map(([name]) => name);
  if (never.length > 0)
    deps.log(`  no earlier deployment to return to: ${never.join(', ')} (first deploy)`);
  return { rolledBack, notRolledBack, firstDeploy: never };
}
