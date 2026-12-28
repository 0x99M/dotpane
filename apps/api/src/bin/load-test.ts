// TESTING §4.9 / TEST-PLAN §3.19 (TC-LD-001, TC-LD-002): starts the real stack as separate
// processes from their own entry points (mock-upstream, egress in test mode, the api with the
// local key provider, from its build) against an existing Postgres and Redis, seeds users through the api, runs
// tests/load/proxy.js with k6, and checks the thresholds. `pnpm test:load`.
//
//   LOAD_DATABASE_URL  default postgres://dotpane:dotpane@127.0.0.1:5432/dotpane (compose)
//   LOAD_REDIS_URL     default redis://127.0.0.1:6379 (compose)
//   LOAD_DURATION      proxy phase, default 5m; LOAD_BASELINE_DURATION default 1m
//   LOAD_LIMITS_DURATION default 2m; LOAD_USERS default 60; LOAD_RATE default 50
//   LOAD_NODE_FLAGS    extra node flags for the started processes, e.g. --trace-gc (diagnosis)
import { randomToken, sha256Hex } from '@dotpane/crypto';
import { authRepository, createDb, migrateDb } from '@dotpane/db';
import { generateTestPki } from '@dotpane/mock-upstream';
import { AUTH } from '@dotpane/shared';
import { type ChildProcess, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../../../../', import.meta.url)));
const env = process.env;
const DATABASE_URL =
  env['LOAD_DATABASE_URL'] ?? 'postgres://dotpane:dotpane@127.0.0.1:5432/dotpane';
const REDIS_URL = env['LOAD_REDIS_URL'] ?? 'redis://127.0.0.1:6379';
const USERS = Number(env['LOAD_USERS'] ?? 60);
const RATE = Number(env['LOAD_RATE'] ?? 50);
const DURATION = env['LOAD_DURATION'] ?? '5m';
const BASELINE_DURATION = env['LOAD_BASELINE_DURATION'] ?? '1m';
const LIMITS_DURATION = env['LOAD_LIMITS_DURATION'] ?? '2m';
const RSS_WARMUP_MS = 180_000; // TC-LD-001, OQ-67
const K6 = env['K6_BIN'] ?? 'k6';
const MU_HOST = 'upstream.mock.dotpane.com';
const APP_ORIGIN = 'http://localhost:3000';

const work = mkdtempSync(join(tmpdir(), 'dotpane-load-'));
const children: ChildProcess[] = [];
const log = (msg: string) => {
  console.log(`[load] ${msg}`);
};

function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        ok(typeof address === 'object' && address !== null ? address.port : 0);
      });
    });
  });
}

/** Sources run directly (erasable TS); the api runs its build, because Nest uses decorators. */
function start(
  name: string,
  entry: string,
  childEnv: Record<string, string>,
  extraFlags: readonly string[] = [],
): ChildProcess {
  const out = join(work, `${name}.log`);
  const args = entry.endsWith('.ts')
    ? ['--conditions=@dotpane/source', join(ROOT, entry)]
    : [join(ROOT, entry)];
  const flags = (env['LOAD_NODE_FLAGS'] ?? '').split(' ').filter((f) => f !== '');
  const child = spawn(process.execPath, [...flags, ...extraFlags, ...args], {
    env: { PATH: env['PATH'] ?? '', ...childEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d: Buffer) => {
    appendFileSync(out, d);
  });
  child.stderr.on('data', (d: Buffer) => {
    appendFileSync(out, d);
  });
  child.on('exit', (code) => {
    if (code === null || code === 0) return;
    log(`${name} exited with ${String(code)}:`);
    try {
      console.log(readFileSync(out, 'utf8').split('\n').slice(-30).join('\n'));
    } catch {
      // no output captured
    }
  });
  children.push(child);
  return child;
}

function httpsGet(url: string, ca: string): Promise<{ status: number; body: string }> {
  return new Promise((ok, fail) => {
    const u = new URL(url);
    const req = https.request(
      {
        host: '127.0.0.1',
        port: u.port,
        path: u.pathname + u.search,
        servername: u.hostname,
        ca,
        headers: { host: u.host },
      },
      (res) => {
        let body = '';
        res.on('data', (c: Buffer) => (body += c.toString()));
        res.on('end', () => {
          ok({ status: res.statusCode ?? 0, body });
        });
      },
    );
    req.on('error', fail);
    req.end();
  });
}

async function waitFor(name: string, probe: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 120; i += 1) {
    if (await probe().catch(() => false)) return;
    await sleep(500);
  }
  throw new Error(`${name} did not become ready`);
}

/**
 * The api's live memory after a full garbage collection (TC-LD-001, OQ-91): V8's heap in use plus
 * external memory (Buffers, ArrayBuffers), read through the api's own inspector. Unlike RSS it
 * doesn't move when V8 merely sizes its heap up, so it measures a leak directly. The inspector
 * listens on 127.0.0.1 only, and only in this local load test.
 */
async function inspectorUrl(logFile: string): Promise<string> {
  for (let i = 0; i < 100; i += 1) {
    const text = existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
    const url = /ws:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]+/.exec(text)?.[0];
    if (url !== undefined) return url;
    await sleep(100);
  }
  throw new Error('the api did not print its inspector address');
}

async function liveMemory(url: string): Promise<number> {
  const ws = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => {
      resolve();
    });
    ws.addEventListener('error', () => {
      reject(new Error('inspector connection failed'));
    });
  });
  let id = 0;
  const call = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      id += 1;
      const mine = id;
      const onMessage = (event: MessageEvent) => {
        const msg = JSON.parse(String(event.data)) as {
          id?: number;
          result?: Record<string, unknown>;
          error?: unknown;
        };
        if (msg.id !== mine) return;
        ws.removeEventListener('message', onMessage);
        if (msg.error !== undefined) reject(new Error(`${method} failed`));
        else resolve(msg.result ?? {});
      };
      ws.addEventListener('message', onMessage);
      ws.send(JSON.stringify({ id: mine, method, params }));
    });
  try {
    await call('HeapProfiler.collectGarbage');
    const { result } = (await call('Runtime.evaluate', {
      expression: '(() => { const m = process.memoryUsage(); return m.heapUsed + m.external; })()',
      returnByValue: true,
    })) as { result?: { value?: unknown } };
    if (typeof result?.value !== 'number') throw new Error('no memory reading');
    return result.value;
  } finally {
    ws.close();
  }
}

function rssKb(pid: number): number {
  const status = readFileSync(`/proc/${String(pid)}/status`, 'utf8');
  return Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? 0);
}

function runK6(
  scenario: string,
  duration: string,
  fixture: string,
): Promise<Record<string, unknown>> {
  const out = join(work, `${scenario}.json`);
  return new Promise((ok, fail) => {
    const k6 = spawn(
      K6,
      [
        'run',
        '--quiet',
        '-e',
        `SCENARIO=${scenario}`,
        '-e',
        `DURATION=${duration}`,
        '-e',
        `RATE=${String(RATE)}`,
        '-e',
        `FIXTURE=${fixture}`,
        '-e',
        `OUT=${out}`,
        join(ROOT, 'tests/load/proxy.js'),
      ],
      { stdio: 'inherit' },
    );
    k6.on('error', fail);
    k6.on('exit', () => {
      // k6 exits non-zero when a threshold in the script fails; the script defines none, and
      // the thresholds are evaluated below from the summary.
      try {
        ok(JSON.parse(readFileSync(out, 'utf8')) as Record<string, unknown>);
      } catch (e) {
        fail(e instanceof Error ? e : new Error(String(e)));
      }
    });
  });
}

interface Summary {
  metrics: Record<string, { values: Record<string, number> } | undefined>;
}
const metric = (s: Record<string, unknown>, name: string, value: string) =>
  (s as unknown as Summary).metrics[name]?.values[value] ?? Number.NaN;

async function main(): Promise<number> {
  // --- database ---------------------------------------------------------------------------
  const handle = createDb(DATABASE_URL, { max: 4 });
  await migrateDb(handle.db);
  const auth = authRepository(handle.db);

  // --- processes ----------------------------------------------------------------------------
  const pki = await generateTestPki();
  writeFileSync(join(work, 'ca.pem'), pki.caCertPem);
  writeFileSync(join(work, 'cert.pem'), pki.certPem);
  writeFileSync(join(work, 'key.pem'), pki.keyPem, { mode: 0o600 });
  const [muPort, egressPort, apiPort] = [await freePort(), await freePort(), await freePort()];
  const hex = () => Buffer.from(randomToken(32), 'base64url').toString('hex');
  const shared = hex();

  start('mock-upstream', 'tooling/mock-upstream/src/main.ts', {
    MOCK_PORT: String(muPort),
    MOCK_HOST: '127.0.0.1',
    MOCK_TLS_DIR: work,
  });
  start('egress', 'apps/egress/src/main.ts', {
    NODE_ENV: 'test',
    PORT: String(egressPort),
    LOG_LEVEL: 'warn',
    EGRESS_SHARED_SECRET: shared,
    EGRESS_TEST_ALLOW_HOSTS: `${MU_HOST}=127.0.0.1:${String(muPort)}`,
    EGRESS_TEST_CA_FILE: join(work, 'ca.pem'),
  });
  const api = start(
    'api',
    'apps/api/dist/main.js',
    {
      NODE_ENV: 'test',
      DEPLOY_ENV: 'ci',
      PORT: String(apiPort),
      LOG_LEVEL: 'warn',
      APP_ORIGIN,
      USERCONTENT_ORIGIN: 'http://localhost:4100',
      DATABASE_URL,
      REDIS_URL,
      EGRESS_URL: `http://127.0.0.1:${String(egressPort)}`,
      EGRESS_SHARED_SECRET: shared,
      AUTH_COOKIE_SECRET: hex(),
      KMS_PROVIDER: 'local',
      LOCAL_KEK: hex(),
      EMAIL_FROM: 'Dotpane <login@dotpane.com>',
      SMTP_URL: 'smtp://127.0.0.1:1025',
      SIGNUP_MODE: 'invite',
      // The load comes from one address at one upstream host (SEC-19, SEC-28).
      LIMIT_API_PER_MINUTE_PER_IP: '1000000',
      LIMIT_API_PER_MINUTE: '1000000',
      LIMIT_PROXY_PER_HOST_PER_MINUTE: '1000000',
    },
    ['--inspect=127.0.0.1:0'],
  );
  const apiUrl = `http://127.0.0.1:${String(apiPort)}`;
  await waitFor(
    'mock-upstream',
    async () =>
      (await httpsGet(`https://${MU_HOST}:${String(muPort)}/healthz`, pki.caCertPem)).status ===
      200,
  );
  await waitFor(
    'egress',
    async () => (await fetch(`http://127.0.0.1:${String(egressPort)}/healthz`)).ok,
  );
  await waitFor('api', async () => (await fetch(`${apiUrl}/healthz`)).ok);
  log(`stack up: api ${apiUrl}, egress :${String(egressPort)}, mock-upstream :${String(muPort)}`);

  // --- seed: users with a session, a pane with a secret slot, an instance, a bound secret ---
  const manifest = JSON.stringify({
    name: 'Load pane',
    size: { default: [4, 2] },
    secrets: { TEST_TOKEN: { label: 'Token', hosts: [MU_HOST], required: true } },
    network: [MU_HOST],
  });
  const seed = async (label: string) => {
    const user = await auth.users.create({
      email: `${label}-${randomToken(6)}@load.dotpane.test`.toLowerCase(),
    });
    // On Pro, the plan whose (configured) limits the load test sets (FR-12.7).
    await auth.planGrants.set(user.email, 'pro', 'load-test');
    const token = randomToken(32);
    const now = new Date();
    await auth.sessions.create({
      id: sha256Hex(token),
      userId: user.id,
      now,
      expiresAt: new Date(now.getTime() + 24 * 3600 * 1000),
      userAgent: 'k6',
      ip: '127.0.0.1',
    });
    const cookie = `${AUTH.sessionCookie}=${token}`;
    const call = async (method: string, path: string, body: unknown) => {
      const res = await fetch(`${apiUrl}${path}`, {
        method,
        headers: {
          cookie,
          'content-type': 'application/json',
          [AUTH.clientHeader]: AUTH.clientHeaderValue,
          origin: APP_ORIGIN,
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`seed ${method} ${path}: ${String(res.status)}`);
      return (await res.json()) as { id: string };
    };
    const pane = await call('POST', '/v1/panes', { name: 'Load', template: 'blank' });
    await call('PUT', `/v1/panes/${pane.id}/draft`, { html: '', css: '', js: '', manifest });
    await call('POST', `/v1/panes/${pane.id}/versions`, {});
    const canvas = await call('POST', '/v1/canvases', { name: 'Load' });
    const instance = await call('POST', `/v1/canvases/${canvas.id}/instances`, { paneId: pane.id });
    const value = `load-${randomToken(16)}`;
    const sec = await call('POST', '/v1/secrets', {
      name: 'TEST_TOKEN',
      value,
      allowedHosts: [MU_HOST],
    });
    await call('PUT', `/v1/instances/${instance.id}/bindings`, { slots: { TEST_TOKEN: sec.id } });
    return { cookie, instanceId: instance.id };
  };
  const users = [];
  for (let i = 0; i < USERS; i += 1) users.push(await seed(`load${String(i)}`));
  const limitsUser = await seed('limits');
  const fixture = join(work, 'fixture.json');
  writeFileSync(
    fixture,
    JSON.stringify({
      apiUrl,
      appOrigin: APP_ORIGIN,
      muHostname: MU_HOST,
      muHost: `${MU_HOST}:${String(muPort)}`,
      users,
      limitsUser,
    }),
  );
  await handle.close();
  log(`seeded ${String(USERS)} users (+1 for the limits run)`);

  // --- TC-LD-001 ----------------------------------------------------------------------------
  const baseline = await runK6('baseline', BASELINE_DURATION, fixture);
  const pid = api.pid ?? 0;
  const samples: { at: number; kb: number }[] = [];
  const started = Date.now();
  const sampler = setInterval(() => {
    samples.push({ at: Date.now() - started, kb: rssKb(pid) });
  }, 5000);
  const inspector = await inspectorUrl(join(work, 'api.log'));
  let warmLive = Number.NaN;
  const warmReading = sleep(RSS_WARMUP_MS).then(async () => {
    warmLive = await liveMemory(inspector);
  });
  const proxy = await runK6('proxy', DURATION, fixture);
  clearInterval(sampler);
  await warmReading;
  const endLive = await liveMemory(inspector);
  const liveGrowth = (endLive - warmLive) / warmLive;
  await sleep(15_000);
  const idleKb = rssKb(pid); // after 15 s without traffic
  // One sample per minute, to tell a steady climb from V8 settling.
  const perMinute = samples
    .filter(
      (x, i) =>
        i === 0 || Math.floor(x.at / 60_000) > Math.floor((samples[i - 1]?.at ?? 0) / 60_000),
    )
    .map((x) => `${String(Math.round(x.at / 1000))} s: ${String(Math.round(x.kb / 1024))} MB`);
  // V8 grows the heap for about 3 min under this load, then holds (OQ-67), so growth is
  // measured from the end of that warm-up to the end of the run.
  const warm = samples.find((x) => x.at >= RSS_WARMUP_MS) ?? samples[0];
  const last = samples.at(-1);
  const rssGrowth =
    warm !== undefined && last !== undefined ? (last.kb - warm.kb) / warm.kb : Number.NaN;

  // --- TC-LD-002 ----------------------------------------------------------------------------
  const reset = https.request({
    host: '127.0.0.1',
    port: muPort,
    path: '/__requests',
    method: 'DELETE',
    servername: MU_HOST,
    ca: pki.caCertPem,
    headers: { host: MU_HOST },
  });
  await new Promise((ok) => reset.end(ok));
  await sleep(61_000); // a fresh rate-limit window for the limits user
  const limits = await runK6('limits', LIMITS_DURATION, fixture);
  const recorded = JSON.parse(
    (await httpsGet(`https://${MU_HOST}:${String(muPort)}/__requests`, pki.caCertPem)).body,
  ) as {
    requests: { at: string; headers: Record<string, string> }[];
    maxConcurrentByUser: Record<string, number>;
  };
  const times = recorded.requests
    .filter((r) => r.headers['x-load-user'] === 'ld2')
    .map((r) => Date.parse(r.at))
    .sort((a, b) => a - b);
  // The api admits at most 60 calls in any 60 s; MU sees them later, each after a different
  // latency. Calls arriving within any (60 s − L) window, where L is the slowest call of the
  // run, were all admitted within one 60 s window, so that count must be ≤ 60 (OQ-67).
  const slowest = Math.ceil(metric(limits, 'http_req_duration', 'max'));
  const window = 60_000 - slowest;
  let maxPerMinute = 0;
  for (let i = 0, j = 0; i < times.length; i += 1) {
    while ((times[i] ?? 0) - (times[j] ?? 0) >= window) j += 1;
    maxPerMinute = Math.max(maxPerMinute, i - j + 1);
  }
  const maxConcurrent = recorded.maxConcurrentByUser['ld2'] ?? 0;

  // --- verdict ------------------------------------------------------------------------------
  const p95Base = metric(baseline, 'http_req_duration', 'p(95)');
  const p95Proxy = metric(proxy, 'http_req_duration', 'p(95)');
  const overhead = p95Proxy - p95Base;
  const errorRate = 1 - metric(proxy, 'checks', 'rate');
  const limitChecks = metric(limits, 'checks', 'rate');
  const rows: [string, string, string, boolean][] = [
    ['TC-LD-001 p95 baseline (direct)', `${p95Base.toFixed(1)} ms`, '—', true],
    ['TC-LD-001 p95 through the proxy', `${p95Proxy.toFixed(1)} ms`, '—', true],
    ['TC-LD-001 added p95', `${overhead.toFixed(1)} ms`, '≤ 150 ms', overhead <= 150],
    ['TC-LD-001 error rate', `${(errorRate * 100).toFixed(3)} %`, '< 0.1 %', errorRate < 0.001],
    [
      `TC-LD-001 api live memory after GC, growth after 3 min warm-up (${String(Math.round(warmLive / 1048576))} → ${String(Math.round(endLive / 1048576))} MB)`,
      `${(liveGrowth * 100).toFixed(1)} %`,
      '< 10 %',
      liveGrowth < 0.1,
    ],
    // RSS also moves when V8 sizes its heap up, which isn't a leak (OQ-91): shown, not gated.
    [
      'TC-LD-001 api RSS growth after 3 min warm-up (not gated)',
      `${(rssGrowth * 100).toFixed(1)} %`,
      '—',
      true,
    ],
    [
      `TC-LD-002 max requests in any 60 s − slowest call (${(window / 1000).toFixed(1)} s window at MU, one user)`,
      String(maxPerMinute),
      '≤ 60',
      maxPerMinute <= 60,
    ],
    [
      'TC-LD-002 max concurrent upstream (one user)',
      String(maxConcurrent),
      '≤ 10',
      maxConcurrent <= 10,
    ],
    [
      'TC-LD-002 responses served or RATE_LIMITED',
      `${(limitChecks * 100).toFixed(2)} %`,
      '100 %',
      limitChecks === 1,
    ],
  ];
  const table = [
    `### Proxy load test (${String(RATE)} req/s, ${DURATION}, ${String(USERS)} users)`,
    '',
    '| Check | Result | Threshold | Pass |',
    '| --- | --- | --- | --- |',
    ...rows.map(([c, r, t, ok]) => `| ${c} | ${r} | ${t} | ${ok ? 'yes' : '**no**'} |`),
    '',
    `api RSS during the proxy phase: ${perMinute.join(', ')}; 15 s after it: ${String(Math.round(idleKb / 1024))} MB.`,
    '',
    `Proxy requests: ${String(metric(proxy, 'http_reqs', 'count'))}; p50 ${metric(proxy, 'http_req_duration', 'med').toFixed(1)} ms, p99 ${metric(proxy, 'http_req_duration', 'p(99)').toFixed(1)} ms.`,
  ].join('\n');
  console.log(table);
  if (env['GITHUB_STEP_SUMMARY'] !== undefined)
    appendFileSync(env['GITHUB_STEP_SUMMARY'], `${table}\n`);
  writeFileSync(join(ROOT, 'load-summary.md'), `${table}\n`);
  return rows.every((r) => r[3]) ? 0 : 1;
}

let code = 1;
try {
  code = await main();
} catch (e) {
  console.error(e);
} finally {
  for (const child of children) child.kill('SIGTERM');
  log(`process logs in ${work}`);
}
process.exit(code);
