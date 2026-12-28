// deploy.yml's Railway helpers (TEST-PLAN §5.4) against a fake GraphQL endpoint.
import { describe, expect, it } from 'vitest';

import {
  buildLogTail,
  cancelSince,
  DeploymentFailed,
  environmentName,
  type Fetch,
  graphql,
  latestBackup,
  RAILWAY_GRAPHQL,
  RailwayError,
  recordDeployments,
  restoreBackup,
  rollback,
  RollbackError,
  serviceIds,
  volumeInstances,
  waitForDeployment,
  waitForWorkflow,
} from './railway.ts';

const TARGET = { token: 'tok', projectId: 'p1', environmentId: 'e1' };

interface Call {
  url: string;
  headers: Record<string, string>;
  query: string;
  variables: Record<string, unknown>;
}

/** Answers each call with the next response in `replies`. */
function fake(replies: unknown[]): { fetch: Fetch; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: (url, init) => {
      const body = JSON.parse(init.body as string) as {
        query: string;
        variables: Record<string, unknown>;
      };
      calls.push({
        url,
        headers: init.headers as Record<string, string>,
        query: body.query,
        variables: body.variables,
      });
      const reply = replies.shift();
      if (reply instanceof Response) return Promise.resolve(reply);
      return Promise.resolve(Response.json(reply));
    },
  };
}

const deployments = (...nodes: { id: string; status: string; createdAt: string }[]) => ({
  data: { deployments: { edges: nodes.map((node) => ({ node })) } },
});

describe('railway helpers', () => {
  it('sends the project token and surfaces API errors', async () => {
    const ok = fake([{ data: { x: 1 } }]);
    expect(await graphql(ok.fetch, 'tok', 'q', {})).toEqual({ x: 1 });
    expect(ok.calls[0]?.url).toBe(RAILWAY_GRAPHQL);
    expect(ok.calls[0]?.headers['project-access-token']).toBe('tok');
    await expect(
      graphql(fake([{ errors: [{ message: 'Not Authorized' }] }]).fetch, 't', 'q', {}),
    ).rejects.toThrow('Not Authorized');
    await expect(
      graphql(fake([new Response('', { status: 502 })]).fetch, 't', 'q', {}),
    ).rejects.toThrow('HTTP 502');
  });

  it('finds services by name and fails on a missing one', async () => {
    const project = {
      data: {
        project: {
          services: {
            edges: [{ node: { id: 's-api', name: 'api' } }, { node: { id: 's-web', name: 'web' } }],
          },
        },
      },
    };
    expect(await serviceIds(fake([project]).fetch, TARGET, ['api', 'web'])).toEqual({
      api: 's-api',
      web: 's-web',
    });
    await expect(serviceIds(fake([project]).fetch, TARGET, ['jobs-rollup'])).rejects.toThrow(
      'no service "jobs-rollup"',
    );
  });

  it('records the latest successful deployment per service, null when never deployed', async () => {
    const f = fake([
      deployments({ id: 'd-api', status: 'SUCCESS', createdAt: '2026-11-10T00:00:00Z' }),
      deployments(),
    ]);
    expect(await recordDeployments(f.fetch, TARGET, { api: 's-api', web: 's-web' })).toEqual({
      api: 'd-api',
      web: null,
    });
    expect(f.calls[0]?.variables).toMatchObject({ s: 's-api', st: { in: ['SUCCESS'] } });
  });

  it('waits for the new deployment: ignores older ones, passes on SUCCESS, fails on CRASHED', async () => {
    const since = new Date('2026-11-10T10:00:00Z');
    const old = { id: 'd-old', status: 'SUCCESS', createdAt: '2026-11-10T09:00:00Z' };
    const opts = { since, timeoutMs: 60_000, pollMs: 1, sleep: () => Promise.resolve() };
    const ok = fake([
      deployments(old),
      deployments({ id: 'd-new', status: 'BUILDING', createdAt: '2026-11-10T10:00:05Z' }, old),
      deployments({ id: 'd-new', status: 'SUCCESS', createdAt: '2026-11-10T10:00:05Z' }, old),
    ]);
    expect(await waitForDeployment(ok.fetch, TARGET, 's-api', opts)).toBe('d-new');
    expect(ok.calls).toHaveLength(3);
    const bad = fake([
      deployments({ id: 'd-new', status: 'CRASHED', createdAt: '2026-11-10T10:00:05Z' }),
    ]);
    await expect(waitForDeployment(bad.fetch, TARGET, 's-api', opts)).rejects.toThrow(
      'deployment d-new ended CRASHED',
    );
  });

  it('LR-09 a failed status read is read again, not taken for a failed deployment', async () => {
    const since = new Date('2026-11-10T10:00:00Z');
    const opts = { since, timeoutMs: 60_000, pollMs: 1, sleep: () => Promise.resolve() };
    const f = fake([
      new Response('bad gateway', { status: 502 }),
      deployments({ id: 'd-new', status: 'SUCCESS', createdAt: '2026-11-10T10:00:05Z' }),
    ]);
    expect(await waitForDeployment(f.fetch, TARGET, 's-api', opts)).toBe('d-new');
    expect(f.calls).toHaveLength(2);
  });

  it('LR-09 a failed deployment names itself, for its build log; the log is the last lines', async () => {
    const since = new Date('2026-11-10T10:00:00Z');
    const opts = { since, timeoutMs: 60_000, pollMs: 1, sleep: () => Promise.resolve() };
    const bad = fake([
      deployments({ id: 'd-new', status: 'FAILED', createdAt: '2026-11-10T10:00:05Z' }),
    ]);
    const error = await waitForDeployment(bad.fetch, TARGET, 's-api', opts).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(DeploymentFailed);
    expect((error as DeploymentFailed).deploymentId).toBe('d-new');
    const logs = fake([
      {
        data: {
          buildLogs: Array.from({ length: 40 }, (_, i) => ({ message: `line ${String(i)}` })),
        },
      },
    ]);
    const tail = await buildLogTail(logs.fetch, TARGET, 'd-new', 30);
    expect(tail).toHaveLength(30);
    expect(tail.at(-1)).toBe('line 39');
    expect(logs.calls[0]?.variables).toEqual({ d: 'd-new', n: 30 });
  });

  it('LR-09 cancels only this run’s deployments that are still on their way', async () => {
    const since = new Date('2026-11-10T10:00:00Z');
    const f = fake([
      deployments(
        { id: 'd-building', status: 'BUILDING', createdAt: '2026-11-10T10:00:05Z' },
        { id: 'd-queued', status: 'QUEUED', createdAt: '2026-11-10T10:00:06Z' },
        { id: 'd-failed', status: 'FAILED', createdAt: '2026-11-10T10:00:02Z' },
        { id: 'd-live', status: 'SUCCESS', createdAt: '2026-11-10T10:00:01Z' },
        { id: 'd-older', status: 'BUILDING', createdAt: '2026-11-10T09:59:00Z' },
      ),
      { data: { deploymentCancel: true } },
      { data: { deploymentCancel: true } },
    ]);
    expect(await cancelSince(f.fetch, TARGET, 's-api', since)).toEqual(['d-building', 'd-queued']);
    expect(
      f.calls.slice(1).map((c) => [c.query.includes('deploymentCancel'), c.variables]),
    ).toEqual([
      [true, { id: 'd-building' }],
      [true, { id: 'd-queued' }],
    ]);
  });

  it('gives up after the timeout', async () => {
    let t = 0;
    const f = fake(Array.from({ length: 5 }, () => deployments()));
    await expect(
      waitForDeployment(f.fetch, TARGET, 's-api', {
        since: new Date(0),
        timeoutMs: 3,
        pollMs: 1,
        sleep: () => Promise.resolve(),
        now: () => t++,
      }),
    ).rejects.toBeInstanceOf(RailwayError);
  });

  it('rolls back every recorded service and skips never-deployed ones', async () => {
    const f = fake([{ data: { deploymentRollback: true } }]);
    expect(await rollback(f.fetch, TARGET, { api: 'd-api', web: null })).toEqual(['api']);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]?.query).toContain('deploymentRollback');
    expect(f.calls[0]?.variables).toEqual({ id: 'd-api' });
  });

  it('waits longer each time Railway refuses a rollback as too quick, then carries on', async () => {
    const tooQuick = { errors: [{ message: 'You are rolling back deployments too quickly.' }] };
    const f = fake([
      { data: { deploymentRollback: true } },
      tooQuick,
      tooQuick,
      tooQuick,
      { data: { deploymentRollback: true } },
    ]);
    const waits: number[] = [];
    const sleep = (ms: number) => {
      waits.push(ms);
      return Promise.resolve();
    };
    expect(
      await rollback(
        f.fetch,
        TARGET,
        { api: 'd-api', web: 'd-web' },
        { waitMs: 5, maxWaitMs: 12, sleep },
      ),
    ).toEqual(['api', 'web']);
    expect(f.calls.map((c) => c.variables)).toEqual([
      { id: 'd-api' },
      { id: 'd-web' },
      { id: 'd-web' },
      { id: 'd-web' },
      { id: 'd-web' },
    ]);
    // 5, 10, then the 12 ms cap.
    expect(waits).toEqual([5, 10, 12]);
  });

  it('by default it keeps trying for about eleven minutes per service', async () => {
    const tooQuick = { errors: [{ message: 'You are rolling back deployments too quickly.' }] };
    let waited = 0;
    const sleep = (ms: number) => {
      waited += ms;
      return Promise.resolve();
    };
    await expect(
      rollback(
        fake(Array.from({ length: 20 }, () => tooQuick)).fetch,
        TARGET,
        { api: 'd' },
        {
          sleep,
        },
      ),
    ).rejects.toBeInstanceOf(RollbackError);
    expect(waited).toBe(690_000);
  });

  it('a service still refused after the retries, or any other error, does not stop the rest', async () => {
    const tooQuick = { errors: [{ message: 'You are rolling back deployments too quickly.' }] };
    const sleep = () => Promise.resolve();
    const f = fake([
      tooQuick,
      tooQuick,
      { errors: [{ message: 'Not Authorized' }] },
      { data: { deploymentRollback: true } },
    ]);
    const error = await rollback(
      f.fetch,
      TARGET,
      { api: 'd-api', web: 'd-web', jobs: 'd-jobs' },
      { retries: 1, sleep },
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RollbackError);
    const e = error as RollbackError;
    expect(e.done).toEqual(['jobs']);
    expect(Object.keys(e.failed)).toEqual(['api', 'web']);
    expect(e.failed['api']).toMatch(/too quickly/);
    expect(e.failed['web']).toMatch(/Not Authorized/);
    expect(e.message).toMatch(
      /^not rolled back: api \(.*too quickly.*\); web \(.*Not Authorized\)$/,
    );
  });

  it('sends an account token as a bearer token (the restore drill)', async () => {
    const f = fake([{ data: { x: 1 } }]);
    await graphql(f.fetch, { account: 'acct' }, 'q', {});
    expect(f.calls[0]?.headers['authorization']).toBe('Bearer acct');
    expect(f.calls[0]?.headers['project-access-token']).toBeUndefined();
  });

  it('restore drill: environment name, volumes by service, the newest backup', async () => {
    const f = fake([
      { data: { environment: { name: 'staging' } } },
      {
        data: {
          environment: {
            volumeInstances: {
              edges: [
                { node: { id: 'v-pg', service: { name: 'postgres' } } },
                { node: { id: 'v-ipg', service: { name: 'infisical-postgres' } } },
              ],
            },
          },
        },
      },
      {
        data: {
          volumeInstanceBackupList: [
            { id: 'b-old', name: null, createdAt: '2026-11-01T03:00:00Z' },
            { id: 'b-new', name: null, createdAt: '2026-11-09T03:00:00Z' },
          ],
        },
      },
      { data: { volumeInstanceBackupList: [] } },
    ]);
    expect(await environmentName(f.fetch, TARGET)).toBe('staging');
    expect(await volumeInstances(f.fetch, TARGET)).toEqual(
      new Map([
        ['postgres', 'v-pg'],
        ['infisical-postgres', 'v-ipg'],
      ]),
    );
    expect((await latestBackup(f.fetch, 'tok', 'v-pg'))?.id).toBe('b-new');
    expect(await latestBackup(f.fetch, 'tok', 'v-ipg')).toBeUndefined();
  });

  it('restores a backup and waits for its workflow; an Error ends the wait', async () => {
    const opts = { timeoutMs: 60_000, pollMs: 1, sleep: () => Promise.resolve() };
    const f = fake([
      { data: { volumeInstanceBackupRestore: { workflowId: 'w1' } } },
      { data: { workflowStatus: { status: 'Running', error: null } } },
      { data: { workflowStatus: { status: 'Complete', error: null } } },
    ]);
    expect(await restoreBackup(f.fetch, 'tok', 'v-pg', 'b-new')).toBe('w1');
    expect(f.calls[0]?.variables).toEqual({ v: 'v-pg', b: 'b-new' });
    await waitForWorkflow(f.fetch, 'tok', 'w1', opts);
    expect(f.calls).toHaveLength(3);
    const bad = fake([{ data: { workflowStatus: { status: 'Error', error: 'disk full' } } }]);
    await expect(waitForWorkflow(bad.fetch, 'tok', 'w1', opts)).rejects.toThrow(
      'workflow w1 ended Error: disk full',
    );
  });
});
