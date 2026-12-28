// Railway public API calls for deploy.yml (TEST-PLAN §5.4): find services by name, record each
// service's current deployment before a deploy, wait for a new deployment to settle, and roll
// back to the recorded deployments. Authenticated with an environment's project token, which
// is what the GitHub environments hold (RAILWAY-SETUP.md).

export const RAILWAY_GRAPHQL = 'https://backboard.railway.com/graphql/v2';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface Target {
  token: Token;
  projectId: string;
  environmentId: string;
}

/** Deployment states that end a wait (Railway's DeploymentStatus). */
const DONE_OK = new Set(['SUCCESS']);
const DONE_BAD = new Set(['FAILED', 'CRASHED', 'REMOVED', 'SKIPPED']);

/** LR-09: states of a deployment still on its way to going live, which a cancel stops. */
const IN_PROGRESS = new Set([
  'QUEUED',
  'WAITING',
  'INITIALIZING',
  'BUILDING',
  'DEPLOYING',
  'NEEDS_APPROVAL',
]);

export class RailwayError extends Error {}

/** A deployment that ended without going live; its id is where the build log is. */
export class DeploymentFailed extends RailwayError {
  readonly deploymentId: string;
  constructor(deploymentId: string, status: string) {
    super(`deployment ${deploymentId} ended ${status}`);
    this.deploymentId = deploymentId;
  }
}

/** A project token (one environment) or an account token (`{ account }`, the restore drill). */
export type Token = string | { account: string };

export async function graphql<T>(
  fetchImpl: Fetch,
  token: Token,
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const auth =
    typeof token === 'string'
      ? { 'project-access-token': token }
      : { authorization: `Bearer ${token.account}` };
  const res = await fetchImpl(RAILWAY_GRAPHQL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...auth },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new RailwayError(`Railway API: HTTP ${String(res.status)}`);
  const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (body.errors !== undefined && body.errors.length > 0)
    throw new RailwayError(`Railway API: ${body.errors.map((e) => e.message).join('; ')}`);
  if (body.data === undefined) throw new RailwayError('Railway API: no data');
  return body.data;
}

/** Service name → id in the target's project. Every name must exist. */
export async function serviceIds(
  fetchImpl: Fetch,
  target: Target,
  names: readonly string[],
): Promise<Record<string, string>> {
  const data = await graphql<{
    project: { services: { edges: { node: { id: string; name: string } }[] } };
  }>(
    fetchImpl,
    target.token,
    'query ($p: String!) { project(id: $p) { services { edges { node { id name } } } } }',
    { p: target.projectId },
  );
  const byName = new Map(data.project.services.edges.map((e) => [e.node.name, e.node.id]));
  const out: Record<string, string> = {};
  for (const name of names) {
    const id = byName.get(name);
    if (id === undefined) throw new RailwayError(`no service "${name}" in the project`);
    out[name] = id;
  }
  return out;
}

interface DeploymentNode {
  id: string;
  status: string;
  createdAt: string;
}

async function deploymentsOf(
  fetchImpl: Fetch,
  target: Target,
  serviceId: string,
  statuses?: readonly string[],
): Promise<DeploymentNode[]> {
  const data = await graphql<{ deployments: { edges: { node: DeploymentNode }[] } }>(
    fetchImpl,
    target.token,
    `
      query ($p: String!, $e: String!, $s: String!, $st: DeploymentStatusInput) {
        deployments(
          first: 5
          input: { projectId: $p, environmentId: $e, serviceId: $s, status: $st }
        ) {
          edges {
            node {
              id
              status
              createdAt
            }
          }
        }
      }
    `,
    {
      p: target.projectId,
      e: target.environmentId,
      s: serviceId,
      st: statuses === undefined ? null : { in: statuses },
    },
  );
  return data.deployments.edges.map((e) => e.node);
}

/** Each service's latest successful deployment id (null for a service never deployed). */
export async function recordDeployments(
  fetchImpl: Fetch,
  target: Target,
  services: Record<string, string>,
): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (const [name, id] of Object.entries(services))
    out[name] = (await deploymentsOf(fetchImpl, target, id, ['SUCCESS']))[0]?.id ?? null;
  return out;
}

export interface WaitOptions {
  /** Only deployments created at or after this time count (the deploy's start). */
  since: Date;
  timeoutMs: number;
  pollMs: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Waits for the service's newest deployment since `since` to succeed; throws if it fails. */
export async function waitForDeployment(
  fetchImpl: Fetch,
  target: Target,
  serviceId: string,
  options: WaitOptions,
): Promise<string> {
  const sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = options.now ?? Date.now;
  const deadline = now() + options.timeoutMs;
  for (;;) {
    // LR-09: one failed status read doesn't end the wait (or roll the release back): read again
    // until the deadline.
    let found: Awaited<ReturnType<typeof deploymentsOf>>;
    try {
      found = await deploymentsOf(fetchImpl, target, serviceId);
    } catch (e) {
      if (now() >= deadline) throw e;
      await sleep(options.pollMs);
      continue;
    }
    const latest = found.find((d) => Date.parse(d.createdAt) >= options.since.getTime());
    if (latest !== undefined && DONE_OK.has(latest.status)) return latest.id;
    if (latest !== undefined && DONE_BAD.has(latest.status))
      throw new DeploymentFailed(latest.id, latest.status);
    if (now() >= deadline)
      throw new RailwayError(
        `no settled deployment within ${String(options.timeoutMs / 1000)} s (${latest?.status ?? 'none yet'})`,
      );
    await sleep(options.pollMs);
  }
}

/**
 * LR-09: cancels the service's deployments made since `since` that are still building or
 * deploying, so one started by an upload that timed out can't go live after a retry or a
 * rollback. Returns the ids cancelled.
 */
export async function cancelSince(
  fetchImpl: Fetch,
  target: Target,
  serviceId: string,
  since: Date,
): Promise<string[]> {
  const pending = (await deploymentsOf(fetchImpl, target, serviceId)).filter(
    (d) => Date.parse(d.createdAt) >= since.getTime() && IN_PROGRESS.has(d.status),
  );
  for (const d of pending)
    await graphql(
      fetchImpl,
      target.token,
      'mutation ($id: String!) { deploymentCancel(id: $id) }',
      { id: d.id },
    );
  return pending.map((d) => d.id);
}

/** LR-09: the last `limit` lines of a deployment's build log (shown when a build fails). */
export async function buildLogTail(
  fetchImpl: Fetch,
  target: Target,
  deploymentId: string,
  limit = 30,
): Promise<string[]> {
  const data = await graphql<{ buildLogs: { message: string }[] }>(
    fetchImpl,
    target.token,
    'query ($d: String!, $n: Int) { buildLogs(deploymentId: $d, limit: $n) { message } }',
    { d: deploymentId, n: limit },
  );
  return data.buildLogs.map((l) => l.message).slice(-limit);
}

/** A rollback that left some services where they were; `done` did go back. */
export class RollbackError extends RailwayError {
  readonly done: string[];
  readonly failed: Record<string, string>;
  constructor(done: string[], failed: Record<string, string>) {
    super(
      `not rolled back: ${Object.entries(failed)
        .map(([name, why]) => `${name} (${why})`)
        .join('; ')}`,
    );
    this.done = done;
    this.failed = failed;
  }
}

/**
 * Rolls each recorded service back to its recorded deployment; skips never-deployed ones. Railway
 * refuses rollbacks in quick succession ("rolling back deployments too quickly"), so a refused one
 * waits longer each time (waitMs, 2 × waitMs, … at most maxWaitMs) and tries again: about nine
 * minutes per service before it gives up. A service that still fails doesn't stop the others;
 * they all get their turn, then RollbackError names the ones left where they were.
 */
export async function rollback(
  fetchImpl: Fetch,
  target: Target,
  recorded: Record<string, string | null>,
  options: {
    retries?: number;
    waitMs?: number;
    maxWaitMs?: number;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<string[]> {
  const { retries = 14, waitMs = 10_000, maxWaitMs = 60_000 } = options;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const done: string[] = [];
  const failed: Record<string, string> = {};
  for (const [name, deploymentId] of Object.entries(recorded)) {
    if (deploymentId === null) continue;
    for (let attempt = 0; ; attempt++) {
      try {
        await graphql(
          fetchImpl,
          target.token,
          'mutation ($id: String!) { deploymentRollback(id: $id) }',
          { id: deploymentId },
        );
        done.push(name);
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const tooQuick = error instanceof RailwayError && /too quickly/i.test(message);
        if (!tooQuick || attempt >= retries) {
          failed[name] = message;
          break;
        }
        await sleep(Math.min(waitMs * (attempt + 1), maxWaitMs));
      }
    }
  }
  if (Object.keys(failed).length > 0) throw new RollbackError(done, failed);
  return done;
}

// --- Restore drill (TC-DR-001, NFR-05) ----------------------------------------------------------

/** The environment's name: the drill refuses to run against `production`. */
export async function environmentName(fetchImpl: Fetch, target: Target): Promise<string> {
  const data = await graphql<{ environment: { name: string } }>(
    fetchImpl,
    target.token,
    'query ($e: String!) { environment(id: $e) { name } }',
    { e: target.environmentId },
  );
  return data.environment.name;
}

/** Service name → its volume instance id in the target environment. */
export async function volumeInstances(
  fetchImpl: Fetch,
  target: Target,
): Promise<Map<string, string>> {
  const data = await graphql<{
    environment: {
      volumeInstances: { edges: { node: { id: string; service: { name: string } } }[] };
    };
  }>(
    fetchImpl,
    target.token,
    'query ($e: String!) { environment(id: $e) { volumeInstances { edges { node { id service { name } } } } } }',
    { e: target.environmentId },
  );
  return new Map(
    data.environment.volumeInstances.edges.map((e) => [e.node.service.name, e.node.id]),
  );
}

export interface Backup {
  id: string;
  name: string | null;
  createdAt: string;
}

/** The newest backup of a volume instance, or undefined when it has none. */
export async function latestBackup(
  fetchImpl: Fetch,
  token: Token,
  volumeInstanceId: string,
): Promise<Backup | undefined> {
  const data = await graphql<{ volumeInstanceBackupList: Backup[] }>(
    fetchImpl,
    token,
    'query ($v: String!) { volumeInstanceBackupList(volumeInstanceId: $v) { id name createdAt } }',
    { v: volumeInstanceId },
  );
  return [...data.volumeInstanceBackupList].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  )[0];
}

/** Starts restoring a backup into its volume instance; returns the workflow id. */
export async function restoreBackup(
  fetchImpl: Fetch,
  token: Token,
  volumeInstanceId: string,
  backupId: string,
): Promise<string> {
  const data = await graphql<{ volumeInstanceBackupRestore: { workflowId: string } }>(
    fetchImpl,
    token,
    'mutation ($v: String!, $b: String!) { volumeInstanceBackupRestore(volumeInstanceId: $v, volumeInstanceBackupId: $b) { workflowId } }',
    { v: volumeInstanceId, b: backupId },
  );
  return data.volumeInstanceBackupRestore.workflowId;
}

/** Waits for a Railway workflow (e.g. a restore) to finish; throws on Error or NotFound. */
export async function waitForWorkflow(
  fetchImpl: Fetch,
  token: Token,
  workflowId: string,
  options: Omit<WaitOptions, 'since'>,
): Promise<void> {
  const sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = options.now ?? Date.now;
  const deadline = now() + options.timeoutMs;
  for (;;) {
    const { workflowStatus } = await graphql<{
      workflowStatus: { status: string; error: string | null };
    }>(
      fetchImpl,
      token,
      'query ($w: String!) { workflowStatus(workflowId: $w) { status error } }',
      {
        w: workflowId,
      },
    );
    if (workflowStatus.status === 'Complete') return;
    if (workflowStatus.status === 'Error' || workflowStatus.status === 'NotFound')
      throw new RailwayError(
        `workflow ${workflowId} ended ${workflowStatus.status}${workflowStatus.error === null ? '' : `: ${workflowStatus.error}`}`,
      );
    if (now() >= deadline)
      throw new RailwayError(
        `workflow ${workflowId} still ${workflowStatus.status} at the timeout`,
      );
    await sleep(options.pollMs);
  }
}
