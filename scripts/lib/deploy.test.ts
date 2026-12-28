// scripts/lib/deploy.ts: the local production deploy (OQ-80) keeps deploy.yml's guarantees
// (TEST-PLAN §5.4): every gate before any Railway call, egress → api → the rest, and a rollback
// to the recorded deployments when production smoke fails. Which services deploy is
// deploy-plan.ts's (OQ-84); here the plan is given.
import { describe, expect, it } from 'vitest';

import {
  type Capture,
  CLI_TOKEN,
  cliFetch,
  deployProduction,
  type DeployDeps,
  DOTPANE_SERVICES,
  gateSteps,
  rollbackSummary,
  spawnCaptureWithin,
  UPLOAD_TIMEOUT_MS,
} from './deploy.ts';
import { DeploymentFailed, graphql, RollbackError, type Target } from './railway.ts';
import type { VerifyStamp } from './verify-stamp.ts';

const app: Target = { token: CLI_TOKEN, projectId: 'p-app', environmentId: 'e-app' };
const egress: Target = { token: CLI_TOKEN, projectId: 'p-eg', environmentId: 'e-eg' };

interface Opts {
  failCommand?: (args: readonly string[]) => boolean;
  failWait?: string;
  smokeFails?: number;
  firstDeploy?: boolean;
  /** The planned services (default: all). */
  deploy?: string[];
  verified?: VerifyStamp;
  /** Railway's answer to rolling back these services: an error (default: it works). */
  rollbackFails?: (names: string[]) => Error | undefined;
  oneAtATime?: boolean;
}

const ALL_SERVICES = ['egress', ...DOTPANE_SERVICES];

function harness(o: Opts = {}) {
  const events: string[] = [];
  const current = new Map<string, string>();
  let smokes = 0;
  const smokeEnvs: Record<string, string>[] = [];
  const logs: string[] = [];
  const deps: DeployDeps = {
    run: (command, args, env, logFile) => {
      events.push(
        `run ${command} ${args.join(' ')}${logFile === undefined ? '' : ` > ${logFile}`}`,
      );
      if (args[0] === 'test:smoke') {
        smokeEnvs.push(env ?? {});
        smokes++;
        return Promise.resolve(smokes <= (o.smokeFails ?? 0) ? 1 : 0);
      }
      return Promise.resolve(o.failCommand?.(args) === true ? 1 : 0);
    },
    // Like Railway, it remembers which deployment each service is on (LR-82 records again).
    railway: {
      record: (target, services) => {
        events.push(`record ${target.projectId} ${services.join(',')}`);
        return Promise.resolve(
          Object.fromEntries(
            services.map((s) => [
              s,
              current.get(s) ?? (o.firstDeploy === true ? null : `old-${s}`),
            ]),
          ),
        );
      },
      wait: (target, service) => {
        events.push(`wait ${service}`);
        // A failed deployment leaves the service on its last good one, as Railway does.
        if (o.failWait === service) return Promise.reject(new Error('deployment d1 ended FAILED'));
        const id =
          current.get(service)?.startsWith('old-') === true ? `old-${service}` : `new-${service}`;
        current.set(service, id);
        return Promise.resolve(id);
      },
      rollback: (target, recorded) => {
        const names = Object.entries(recorded)
          .filter(([, id]) => id !== null)
          .map(([n]) => n);
        events.push(`rollback ${target.projectId} ${names.join(',')}`);
        const error = o.rollbackFails?.(names);
        if (error === undefined) for (const n of names) current.set(n, `old-${n}`);
        return error === undefined ? Promise.resolve(names) : Promise.reject(error);
      },
    },
    log: (line) => logs.push(line),
    now: () => new Date('2026-11-12T00:00:00Z'),
    app,
    egress,
    smokeEnv: { SMOKE_SESSION: 'sess' },
    browserEnv: {},
    verified: o.verified ?? null,
    saveRecord: (r) =>
      events.push(`save ${Object.keys(r.app).length + Object.keys(r.egress).length}`),
    plan: (live) => {
      events.push(`plan ${Object.keys(live).sort().join(',')}`);
      const deploy = o.deploy ?? ALL_SERVICES;
      return {
        deploy,
        unchanged: ALL_SERVICES.filter((s) => !deploy.includes(s)).map((service) => ({
          service,
          commit: 'c'.repeat(40),
        })),
        reasons: Object.fromEntries(deploy.map((s) => [s, 'changed'])),
      };
    },
    logFile: (service) => `/logs/${service}.log`,
    saveState: (deployed) => {
      events.push(`saveState ${JSON.stringify(deployed)}`);
    },
    ...(o.oneAtATime === undefined ? {} : { oneAtATime: o.oneAtATime }),
  };
  return { deps, events, smokeEnvs, logs };
}

const railwayEvents = (events: string[]) =>
  events.filter((e) => !e.startsWith('run docker') && !e.startsWith('run pnpm'));
const upEvent = (service: string, target: Target) =>
  `run railway up --detach --service ${service} --environment ${target.environmentId} --project ${target.projectId} > /logs/${service}.log`;

describe('gateSteps', () => {
  it('runs G1–G7 with all browsers and no skip switches', () => {
    const steps = gateSteps({ PW_TEST_CONNECT_WS_ENDPOINT: 'ws://127.0.0.1:3333/' });
    const pnpm = steps.filter((s) => s.command === 'pnpm').map((s) => s.args.join(' '));
    expect(pnpm).toEqual([
      'verify',
      'test:kms',
      'e2e:up',
      'test:e2e',
      'test:e2e:perf',
      'test:load',
    ]);
    // G9 runs after the gates in the same browsers: nothing may remove their container.
    expect(steps.flatMap((s) => s.args)).not.toContain('e2e:down');
    const e2e = steps.find((s) => s.args[0] === 'test:e2e');
    expect(e2e?.env).toEqual({ CI: 'true', PW_TEST_CONNECT_WS_ENDPOINT: 'ws://127.0.0.1:3333/' });
    expect(steps.flatMap((s) => s.args).filter((a) => /skip|--project|--grep/.test(a))).toEqual([]);
  });

  it('a verify that passed on this commit stands for G1–G4; G5–G7 still run', () => {
    const verified = { commit: 'a'.repeat(40), node: 'v24.14.1', at: '2026-11-17T03:00:00.000Z' };
    const pnpm = gateSteps({}, verified)
      .filter((s) => s.command === 'pnpm')
      .map((s) => s.args.join(' '));
    expect(pnpm).toEqual(['test:kms', 'e2e:up', 'test:e2e', 'test:e2e:perf', 'test:load']);
  });
});

describe('gateSteps, quick lane (OQ-164)', () => {
  it('runs verify, G6 in Chromium alone and nothing of G5 or G7, and records no gate', () => {
    const steps = gateSteps(
      { PW_TEST_CONNECT_WS_ENDPOINT: 'ws://127.0.0.1:3333/' },
      null,
      {},
      'quick',
    );
    expect(steps.filter((s) => s.command === 'pnpm').map((s) => s.args.join(' '))).toEqual([
      'verify',
      'e2e:up',
      'test:e2e --project chromium',
    ]);
    expect(steps.some((s) => s.completes !== undefined)).toBe(false);
    expect(steps.flatMap((s) => s.args)).not.toContain('e2e:down');
    const e2e = steps.find((s) => s.args[0] === 'test:e2e');
    expect(e2e?.env).toEqual({ CI: 'true', PW_TEST_CONNECT_WS_ENDPOINT: 'ws://127.0.0.1:3333/' });
    // A verify that passed on this commit stands here too; a full lane is unchanged.
    const verified = { commit: 'a'.repeat(40), node: 'v24.14.1', at: '2026-11-17T03:00:00.000Z' };
    expect(
      gateSteps({}, verified, {}, 'quick')
        .filter((s) => s.command === 'pnpm')
        .map((s) => s.args[0]),
    ).toEqual(['e2e:up', 'test:e2e']);
    expect(gateSteps({}, null, {}, 'full')).toEqual(gateSteps({}));
  });
});

describe('deployProduction', () => {
  it('deploys only after every gate: egress, then api, then usercontent, then the rest together, then smoke', async () => {
    const { deps, events, smokeEnvs } = harness();
    expect(await deployProduction(deps)).toEqual({ ok: true });
    const firstRailway = events.findIndex(
      (e) => !e.startsWith('run docker') && !e.startsWith('run pnpm'),
    );
    expect(events.slice(0, firstRailway).filter((e) => e.startsWith('run pnpm'))).toHaveLength(6);
    // LR-80: usercontent is live before the web that names its runtime.
    const rest = ['web', 'jobs-cleanup', 'jobs-rollup', 'jobs-referrals'];
    expect(railwayEvents(events)).toEqual([
      'record p-app api,usercontent,web,jobs-cleanup,jobs-rollup,jobs-referrals',
      'record p-eg egress',
      'save 7',
      `plan ${[...ALL_SERVICES].sort().join(',')}`,
      upEvent('egress', egress),
      'wait egress',
      upEvent('api', app),
      'wait api',
      upEvent('usercontent', app),
      'wait usercontent',
      // The last wave starts every upload before waiting on any of them.
      ...rest.map((s) => upEvent(s, app)),
      ...rest.map((s) => `wait ${s}`),
      `saveState ${JSON.stringify(Object.fromEntries(ALL_SERVICES.map((s) => [s, `new-${s}`])))}`,
    ]);
    expect(events.at(-2)).toBe('run pnpm test:smoke');
    expect(smokeEnvs).toEqual([{ SMOKE_MODE: 'production', SMOKE_SESSION: 'sess' }]);
  });

  it('LR-81 stops when the folder is no longer the commit the gates passed', async () => {
    // Moved right after the gates: nothing recorded, nothing uploaded.
    const early = harness();
    early.deps.sourceProblem = () => 'HEAD moved';
    expect(await deployProduction(early.deps)).toMatchObject({
      ok: false,
      stage: 'gates',
      detail: 'HEAD moved',
    });
    expect(railwayEvents(early.events)).toEqual([]);
    // Moved between waves: what this run deployed goes back.
    const late = harness();
    let calls = 0;
    late.deps.sourceProblem = () => (++calls >= 3 ? 'a file changed' : undefined);
    const result = await deployProduction(late.deps);
    expect(result).toMatchObject({ ok: false, stage: 'deploy', detail: 'a file changed' });
    expect(railwayEvents(late.events)).toContain(upEvent('egress', egress));
    expect(railwayEvents(late.events)).not.toContain(upEvent('api', app));
    expect(!result.ok && result.rolledBack).toEqual(['egress']);
  });

  it('one at a time, each upload waits for the deployment before it', async () => {
    const { deps, events } = harness({ oneAtATime: true });
    expect(await deployProduction(deps)).toEqual({ ok: true });
    const deploys = railwayEvents(events).filter((e) => !/^(record|save|plan) /.test(e));
    expect(deploys).toEqual([
      ...ALL_SERVICES.flatMap((s) => [upEvent(s, s === 'egress' ? egress : app), `wait ${s}`]),
      `saveState ${JSON.stringify(Object.fromEntries(ALL_SERVICES.map((s) => [s, `new-${s}`])))}`,
    ]);
  });

  it('one at a time, a failure stops the uploads and rolls back what this run started', async () => {
    const { deps, events } = harness({ oneAtATime: true, failWait: 'web' });
    expect(await deployProduction(deps)).toMatchObject({
      ok: false,
      stage: 'deploy',
      // LR-82: the reverse of the deploy order, each one waited for; web's own deployment
      // failed, so it is still on its recorded one and is left alone.
      rolledBack: ['usercontent', 'api', 'egress'],
    });
    expect(events).not.toContain(upEvent('jobs-cleanup', app));
  });

  it('deploys only the planned services and records only those as live', async () => {
    const { deps, events } = harness({ deploy: ['api', 'web'] });
    expect(await deployProduction(deps)).toEqual({ ok: true });
    expect(events.filter((e) => e.startsWith('run railway') || e.startsWith('saveState'))).toEqual([
      upEvent('api', app),
      upEvent('web', app),
      'saveState {"api":"new-api","web":"new-web"}',
    ]);
  });

  it('with nothing to deploy it still smoke-tests production', async () => {
    const { deps, events } = harness({ deploy: [] });
    expect(await deployProduction(deps)).toEqual({ ok: true });
    expect(events.filter((e) => e.startsWith('run railway'))).toEqual([]);
    expect(events.slice(-2)).toEqual(['run pnpm test:smoke', 'saveState {}']);
  });

  it('a failed gate stops before any Railway call and cleans the local stack', async () => {
    const { deps, events } = harness({ failCommand: (a) => a[0] === 'test:e2e' });
    expect(await deployProduction(deps)).toMatchObject({ ok: false, stage: 'gates' });
    expect(railwayEvents(events)).toEqual([]);
    expect(events.at(-1)).toMatch(/^run docker compose .* down --volumes/);
  });

  it('a failed deployment rolls back what this run deployed and skips smoke', async () => {
    const { deps, events } = harness({ failWait: 'api' });
    expect(await deployProduction(deps)).toMatchObject({
      ok: false,
      stage: 'deploy',
      // api's deployment failed, so it is still on its recorded one.
      rolledBack: ['egress'],
    });
    expect(events).not.toContain(upEvent('usercontent', app));
    expect(events.filter((e) => e === 'run pnpm test:smoke')).toEqual([]);
    expect(events.some((e) => e.startsWith('saveState'))).toBe(false);
  });

  it('a failure in the parallel wave rolls back every other service of the run, newest first', async () => {
    const { deps, events } = harness({ failWait: 'web' });
    expect(await deployProduction(deps)).toMatchObject({
      ok: false,
      stage: 'deploy',
      detail: 'web: deployment d1 ended FAILED',
      rolledBack: [...DOTPANE_SERVICES.filter((s) => s !== 'web')].reverse().concat('egress'),
    });
    expect(events).toContain(upEvent('jobs-rollup', app));
  });

  it('LR-09, LR-10 an upload is detached with a time limit, and one failure is tried again', async () => {
    let failures = 0;
    const { deps, events } = harness({
      failCommand: (a) => a[0] === 'up' && a[3] === 'api' && failures++ === 0,
    });
    const limits: (number | undefined)[] = [];
    const run = deps.run;
    deps.run = (command, args, env, logFile, timeoutMs) => {
      if (args[0] === 'up') limits.push(timeoutMs);
      return run(command, args, env, logFile, timeoutMs);
    };
    expect(await deployProduction(deps)).toEqual({ ok: true });
    expect(events.filter((e) => e === upEvent('api', app))).toHaveLength(2);
    expect(limits.every((l) => l === UPLOAD_TIMEOUT_MS)).toBe(true);
  });

  it('LR-10 with an upload folder, `railway up` sends that folder as the root', async () => {
    const { deps, events } = harness();
    deps.stage = (service) => `/tmp/upload-${service === 'jobs-referrals' ? 'api' : service}`;
    expect(await deployProduction(deps)).toEqual({ ok: true });
    const ups = events.filter((e) => e.startsWith('run railway up'));
    expect(ups).toContain(
      `run railway up /tmp/upload-api --path-as-root --detach --service api --environment ${app.environmentId} --project ${app.projectId} > /logs/api.log`,
    );
    expect(ups.every((e) => e.includes(' --path-as-root --detach '))).toBe(true);
  });

  it('a failed `railway up` is a failed deployment too', async () => {
    const { deps } = harness({ failCommand: (a) => a[0] === 'up' && a[3] === 'api' });
    expect(await deployProduction(deps)).toMatchObject({ ok: false, stage: 'deploy' });
  });

  it('LR-09 an upload that failed may have started a deployment: it is cancelled before the retry and before the rollback', async () => {
    const { deps, events } = harness({ failCommand: (a) => a[0] === 'up' && a[3] === 'api' });
    deps.railway.cancelSince = (target, service) => {
      events.push(`cancel ${service}`);
      return Promise.resolve(service === 'api' ? ['d-stray'] : []);
    };
    expect(await deployProduction(deps)).toMatchObject({ ok: false, stage: 'deploy' });
    const api = railwayEvents(events).filter((e) => e.includes(' api ') || e.endsWith(' api'));
    expect(api.slice(0, 4)).toEqual([
      upEvent('api', app),
      'cancel api',
      upEvent('api', app),
      'cancel api',
    ]);
    // And once more for every service this run touched, before it rolls back.
    const back = events.slice(
      events.indexOf('cancel api', events.lastIndexOf(upEvent('api', app))) + 1,
    );
    expect(back.filter((e) => e.startsWith('cancel'))).toEqual(['cancel egress', 'cancel api']);
  });

  it('LR-09 a build that fails shows the end of its build log; a log that can’t be read is said so', async () => {
    const { deps, logs } = harness();
    deps.railway.wait = (_target, service) =>
      service === 'api'
        ? Promise.reject(new DeploymentFailed('d-api', 'FAILED'))
        : Promise.resolve(`new-${service}`);
    deps.railway.buildLog = (_target, id) => Promise.resolve([`${id}: step 3 failed`, 'exit 1']);
    expect(await deployProduction(deps)).toMatchObject({ ok: false, stage: 'deploy' });
    expect(logs).toEqual(
      expect.arrayContaining([
        '  api: the end of the build log of d-api:',
        '    | d-api: step 3 failed',
        '    | exit 1',
      ]),
    );
    const again = harness();
    again.deps.railway.wait = () => Promise.reject(new DeploymentFailed('d-eg', 'FAILED'));
    again.deps.railway.buildLog = () => Promise.reject(new Error('HTTP 502'));
    expect(await deployProduction(again.deps)).toMatchObject({ ok: false });
    expect(again.logs).toContain(
      '  egress: the build log of d-eg could not be read; see it in Railway',
    );
  });

  it('LR-09 a failing check for a stray deployment is reported, and the deploy carries on to its rollback', async () => {
    const { deps, logs } = harness({ failCommand: (a) => a[0] === 'up' && a[3] === 'api' });
    deps.railway.cancelSince = () => Promise.reject(new Error('HTTP 502'));
    expect(await deployProduction(deps)).toMatchObject({ ok: false, stage: 'deploy' });
    expect(logs).toContain(
      '  api: could not check for a deployment still building (HTTP 502); check it in Railway',
    );
  });

  it('a failed production smoke rolls back and smoke-tests the rolled-back release', async () => {
    const { deps, events } = harness({ smokeFails: 1 });
    expect(await deployProduction(deps)).toMatchObject({ ok: false, stage: 'smoke' });
    const tail = events.slice(events.indexOf('run pnpm test:smoke'));
    // LR-82: what is live is read again, the app's services go back newest wave first, then
    // egress, and each rollback is waited for before the smoke of the rolled-back release.
    const reversed = [...DOTPANE_SERVICES].reverse();
    expect(tail).toEqual([
      'run pnpm test:smoke',
      `record p-app ${reversed.join(',')}`,
      `rollback p-app ${reversed.join(',')}`,
      ...reversed.map((s) => `wait ${s}`),
      'record p-eg egress',
      'rollback p-eg egress',
      'wait egress',
      'run pnpm test:smoke',
    ]);
  });

  it('a failed smoke rolls back only the services this run deployed', async () => {
    const { deps, events } = harness({ smokeFails: 1, deploy: ['web'] });
    expect(await deployProduction(deps)).toMatchObject({ ok: false, rolledBack: ['web'] });
    expect(events.filter((e) => e.startsWith('rollback'))).toEqual(['rollback p-app web']);
  });

  it('on a first deploy there is nothing to roll back to, and it says so', async () => {
    const { deps, events } = harness({ smokeFails: 1, firstDeploy: true });
    expect(await deployProduction(deps)).toEqual({
      ok: false,
      stage: 'smoke',
      detail: 'G9 production smoke',
      rolledBack: [],
      notRolledBack: {},
      firstDeploy: ['egress', ...DOTPANE_SERVICES],
    });
    expect(events.filter((e) => e === 'run pnpm test:smoke')).toHaveLength(1);
  });
});

describe('rollbackSummary', () => {
  it('says where production is after a failed deploy', () => {
    const none = { rolledBack: [], notRolledBack: {}, firstDeploy: [] };
    expect(rollbackSummary({ ...none, rolledBack: ['web', 'api'] })).toBe(
      '  rolled back: web, api',
    );
    expect(rollbackSummary({ ...none, notRolledBack: { api: 'old-api' } })).toBe(
      '  nothing was rolled back',
    );
    expect(rollbackSummary({ ...none, firstDeploy: ['egress'] })).toBe(
      '  nothing to roll back to (first deploy of egress): check the services in Railway',
    );
    // An upload that failed before anything changed (2026-11-22): not a first deploy.
    expect(rollbackSummary(none)).toBe(
      '  production is unchanged: every service is still on its recorded deployment',
    );
  });
});

describe('deployProduction: verify record and partial rollbacks', () => {
  it('with a verify record it says so and runs every other gate', async () => {
    const verified = { commit: 'a'.repeat(40), node: 'v24.14.1', at: '2026-11-17T03:00:00.000Z' };
    const { deps, events, logs } = harness({ verified });
    expect(await deployProduction(deps)).toEqual({ ok: true });
    expect(events).not.toContain('run pnpm verify');
    expect(events.filter((e) => e.startsWith('run pnpm'))).toHaveLength(6);
    expect(logs[0]).toBe(
      `✔ G1–G4 pnpm verify passed on aaaaaaaaaaaa at ${verified.at} (Node v24.14.1); not run again`,
    );
  });

  it('LR-09 a gate that passed on this commit is not run again; each one that passes is recorded', async () => {
    const at = '2026-11-22T12:00:00.000Z';
    const { deps, events, logs } = harness();
    const recorded: string[] = [];
    deps.gatesPassed = { G6: at };
    deps.gatePassed = (gate) => recorded.push(gate);
    expect(await deployProduction(deps)).toEqual({ ok: true });
    expect(events.some((e) => e.includes('test:e2e'))).toBe(false);
    expect(events.some((e) => e.includes('test:kms'))).toBe(true);
    expect(events.some((e) => e.includes('test:load'))).toBe(true);
    expect(recorded).toEqual(['G5', 'G7']);
    expect(logs).toContain(`✔ G6 passed on this commit at ${at}; not run again`);
  });

  it('LR-09 a gate that fails leaves no record; the ones before it keep theirs', async () => {
    const { deps } = harness({ failCommand: (a) => a[0] === 'test:e2e' });
    const recorded: string[] = [];
    deps.gatePassed = (gate) => recorded.push(gate);
    expect(await deployProduction(deps)).toMatchObject({ ok: false, stage: 'gates' });
    expect(recorded).toEqual(['G5']);
  });

  it('LR-09 Ctrl-C stops before the next wave and rolls back what this run deployed', async () => {
    const { deps, events, logs } = harness();
    // Pressed while egress (the first wave) was deploying.
    deps.aborted = () => events.includes('wait egress');
    const result = await deployProduction(deps);
    expect(result).toMatchObject({ ok: false, stage: 'deploy', detail: 'stopped by Ctrl-C' });
    expect(events.some((e) => e.includes('railway up') && e.includes('--service api'))).toBe(false);
    expect(events).toContain('rollback p-eg egress');
    expect(logs).toContain('✖ stopped by Ctrl-C');
    expect(events).not.toContain('run pnpm test:smoke');
  });

  it('LR-09 Ctrl-C during the gates stops there, with nothing deployed', async () => {
    const { deps, events } = harness();
    deps.aborted = () => events.some((e) => e.includes('test:kms'));
    expect(await deployProduction(deps)).toMatchObject({ ok: false, stage: 'gates' });
    expect(events.some((e) => e.includes('test:e2e'))).toBe(false);
    expect(events.some((e) => e.includes('railway up'))).toBe(false);
  });

  it('a service Railway will not roll back is reported; the others still go back', async () => {
    const { deps, events, logs } = harness({
      smokeFails: 1,
      rollbackFails: (names) =>
        names.includes('jobs-rollup')
          ? new RollbackError(
              names.filter((n) => n !== 'jobs-rollup'),
              { 'jobs-rollup': 'Railway API: You are rolling back deployments too quickly' },
            )
          : undefined,
    });
    expect(await deployProduction(deps)).toEqual({
      ok: false,
      stage: 'smoke',
      detail: 'G9 production smoke',
      rolledBack: ['jobs-referrals', 'jobs-cleanup', 'web', 'usercontent', 'api', 'egress'],
      notRolledBack: { 'jobs-rollup': 'old-jobs-rollup' },
      firstDeploy: [],
    });
    expect(logs).toContain(
      '✖ jobs-rollup was not rolled back (Railway API: You are rolling back deployments too quickly): redeploy old-jobs-rollup in Railway',
    );
    // What did go back is still smoke-tested.
    expect(events.at(-1)).toBe('run pnpm test:smoke');
  });

  it("any other rollback error leaves that project's services reported, not thrown", async () => {
    const { deps } = harness({
      smokeFails: 1,
      rollbackFails: (names) => (names.includes('egress') ? new Error('offline') : undefined),
    });
    expect(await deployProduction(deps)).toMatchObject({
      ok: false,
      rolledBack: [...DOTPANE_SERVICES].reverse(),
      notRolledBack: { egress: 'old-egress' },
    });
  });
});

describe('cliFetch', () => {
  function fakeCli(stdout: string) {
    const calls: { args: readonly string[]; stdin: string | undefined }[] = [];
    const capture: Capture = (_command, args, stdin) => {
      calls.push({ args, stdin });
      return Promise.resolve({ code: 0, stdout });
    };
    return { fetch: cliFetch(capture), calls };
  }

  it('sends the query as an argument and the variables on stdin', async () => {
    const cli = fakeCli('{"data":{"environment":{"name":"production"}}}');
    const data = await graphql<{ environment: { name: string } }>(
      cli.fetch,
      CLI_TOKEN,
      'query ($e: String!) { environment(id: $e) { name } }',
      { e: 'env-1' },
    );
    expect(data.environment.name).toBe('production');
    expect(cli.calls).toEqual([
      {
        args: ['api', '--variables', '@-', 'query ($e: String!) { environment(id: $e) { name } }'],
        stdin: '{"e":"env-1"}',
      },
    ]);
  });

  it('passes GraphQL errors through and fails on non-JSON output', async () => {
    await expect(
      graphql(fakeCli('{"errors":[{"message":"Not Authorized"}]}').fetch, CLI_TOKEN, 'q', {}),
    ).rejects.toThrow('Railway API: Not Authorized');
    await expect(
      graphql(fakeCli('Unauthorized. Please login').fetch, CLI_TOKEN, 'q', {}),
    ).rejects.toThrow('HTTP 502');
  });
});

describe('spawnCaptureWithin (LR-09)', () => {
  it('kills a command that runs past its limit and reports exit 124', async () => {
    const started = Date.now();
    const slow = await spawnCaptureWithin(200)('sleep', ['5']);
    expect(slow).toEqual({ code: 124, stdout: '' });
    expect(Date.now() - started).toBeLessThan(3000);
    expect(await spawnCaptureWithin(5000)('sh', ['-c', 'cat; echo done'], 'in ')).toEqual({
      code: 0,
      stdout: 'in done\n',
    });
  });
});
