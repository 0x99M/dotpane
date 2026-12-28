// ProxyService orchestration with in-memory fakes and real encryption: step order (TDD §8.2),
// SEC-15, cache, limits and bookkeeping. The container-backed suites (proxy.int / proxy.sec)
// cover the same paths end to end through egress and mock-upstream.
import { encryptSecret, generateDataKey, KmsUnavailableError } from '@dotpane/crypto';
import type { Repositories, User } from '@dotpane/db';
import {
  type EgressRequest,
  type EgressResponse,
  FREE_ONCE,
  ManifestSchema,
  type ProxyRequest,
} from '@dotpane/shared';
import type { Redis } from 'ioredis';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import type { BillingService } from '../billing/billing.service.ts';
import { loadConfig } from '../config/env.ts';
import type { EgressClient } from '../egress/egress-client.ts';
import { AppError } from '../http/problem.ts';
import { createLogger } from '../logging/logger.ts';
import type { LimitResult, RateLimiter } from '../ratelimit/rate-limiter.ts';
import type { DataKeyService } from '../secrets/data-keys.service.ts';
import { LogCapture } from '../testing/log-capture.ts';
import { testEnv } from '../testing/env.ts';
import { GoogleTokenService } from './google-token.ts';
import {
  CACHE_BYTES_PER_HOUR,
  CACHE_HIT_BYTES_PER_DAY,
  cacheBytesKey,
  inflightKey,
  ProxyService,
  usageHitsKey,
  usageKey,
  usageOnceKey,
} from './proxy.service.ts';

const U = 'upstream.mock.dotpane.com';
const USER = { id: '0190a3c4-5b6d-7e8f-9a0b-000000000001' } as User;
const INSTANCE = '0190a3c4-5b6d-7e8f-9a0b-000000000002';
const PANE = '0190a3c4-5b6d-7e8f-9a0b-000000000003';
const SECRET_ID = '0190a3c4-5b6d-7e8f-9a0b-000000000004';
const NOW = new Date('2026-11-07T10:00:00.000Z');

const manifest = ManifestSchema.parse({
  name: 'P',
  size: { default: [4, 2] },
  secrets: { TEST_TOKEN: { label: 'T', hosts: [U], required: true } },
  network: [U, 'other.mock.dotpane.com'],
});

/** Just enough of ioredis for the proxy. `down` makes every command fail. */
class FakeRedis {
  store = new Map<string, string>();
  down = false;
  failOn = new Set<string>();
  #check(op: string) {
    if (this.down || this.failOn.has(op))
      throw Object.assign(new Error('redis down'), { code: 'ECONNREFUSED' });
  }
  get(k: string) {
    this.#check('get');
    return Promise.resolve(this.store.get(k) ?? null);
  }
  set(k: string, v: string) {
    this.#check('set');
    this.store.set(k, v);
    return Promise.resolve('OK');
  }
  /** Sorted sets, for the in-flight slots (LR-45): member → score. */
  zsets = new Map<string, Map<string, number>>();
  /** The in-flight script: drop expired, add, count. */
  eval(_script: string, _n: number, k: string, now: string, deadline: string, id: string) {
    this.#check('eval');
    if (this.failOn.has('garbled')) return Promise.resolve(null);
    const set = this.zsets.get(k) ?? new Map<string, number>();
    for (const [m, score] of set) if (score <= Number(now)) set.delete(m);
    set.set(id, Number(deadline));
    this.zsets.set(k, set);
    return Promise.resolve(set.size);
  }
  zrem(k: string, member: string) {
    this.#check('zrem');
    return Promise.resolve(this.zsets.get(k)?.delete(member) === true ? 1 : 0);
  }
  clear() {
    this.store.clear();
    this.zsets.clear();
  }
  /** Live slots in `k`, as a count. */
  slots(k: string): number {
    return this.zsets.get(k)?.size ?? 0;
  }
  /** `n` calls in flight until `deadline` (ms). */
  fill(k: string, n: number, deadline: number) {
    const set = new Map<string, number>();
    for (let i = 0; i < n; i++) set.set(`held-${String(i)}`, deadline);
    this.zsets.set(k, set);
  }
  multi() {
    const ops: (() => unknown)[] = [];
    const chain = {
      incr: (k: string) => {
        ops.push(() => {
          const n = Number(this.store.get(k) ?? 0) + 1;
          this.store.set(k, String(n));
          return n;
        });
        return chain;
      },
      incrby: (k: string, by: number) => {
        ops.push(() => {
          const n = Number(this.store.get(k) ?? 0) + by;
          this.store.set(k, String(n));
          return n;
        });
        return chain;
      },
      pexpire: () => (ops.push(() => 1), chain),
      expire: () => (ops.push(() => 1), chain),
      exec: () => {
        this.#check('exec');
        if (this.failOn.has('garbled')) return Promise.resolve([]);
        return Promise.resolve(ops.map((op) => [null, op()]));
      },
    };
    return chain;
  }
}

function setup(env: Record<string, string> = {}) {
  const config = loadConfig(testEnv(env));
  const dek = generateDataKey();
  const sealed = encryptSecret({
    dek,
    plaintext: TEST_SECRET,
    userId: USER.id,
    secretId: SECRET_ID,
  });
  const secretRow = {
    id: SECRET_ID,
    userId: USER.id,
    name: 'TEST_TOKEN',
    ...sealed,
    allowedHosts: [U],
    // LR-64: these cases put the key in the URL and the body too (the default is one header).
    placement: 'anywhere',
    updatedAt: NOW,
  };
  const state = {
    bindings: [{ slot: 'TEST_TOKEN', secretId: SECRET_ID }],
    secrets: [secretRow] as unknown[],
    draft: JSON.stringify({ ...manifest, network: [U, 'preview.mock.dotpane.com'] }),
    logs: [] as Record<string, unknown>[],
    touched: [] as string[][],
  };
  const repos = {
    instances: {
      get: (_u: string, id: string) =>
        Promise.resolve(
          id === INSTANCE
            ? {
                instance: { id, pinnedVersionNumber: null },
                pane: {
                  id: PANE,
                  listingVersion: null,
                  imported: false,
                  heldAt: null,
                  writeHosts: [],
                },
              }
            : undefined,
        ),
    },
    versions: { latest: () => Promise.resolve({ number: 1, manifest }) },
    bindings: {
      listForInstance: () => Promise.resolve(state.bindings),
      listForPreview: () => Promise.resolve(state.bindings),
    },
    panes: {
      get: (_u: string, id: string) =>
        Promise.resolve(
          id === PANE
            ? {
                id,
                draftManifest: { raw: state.draft },
                listingVersion: null,
                imported: false,
                writeHosts: [],
              }
            : undefined,
        ),
    },
    secrets: {
      getMany: () => Promise.resolve(state.secrets),
      touchLastUsed: (_u: string, ids: string[]) => {
        state.touched.push(ids);
        return Promise.resolve(ids.length);
      },
    },
    proxyLogs: {
      insert: (row: Record<string, unknown>) => {
        state.logs.push(row);
        return Promise.resolve();
      },
    },
  } as unknown as Repositories;
  const redis = new FakeRedis();
  const limiter = {
    slidingWindow: vi.fn<(key: string, limit: number, windowMs: number) => Promise<LimitResult>>(
      () => Promise.resolve({ allowed: true }),
    ),
  };
  let upstream: EgressResponse = {
    status: 200,
    statusText: 'OK',
    headers: [['content-type', 'text/plain']],
    body: Buffer.from(`leaked:Bearer ${TEST_SECRET}`).toString('base64'),
    durationMs: 3,
    resolvedAddress: '93.184.216.34',
  };
  const sent: EgressRequest[] = [];
  const egress = {
    fetch: vi.fn((r: EgressRequest) => {
      sent.push(r);
      return Promise.resolve(upstream);
    }),
  };
  const dataKeys = { dekFor: vi.fn(() => Promise.resolve(Buffer.from(dek))) };
  // The plan's limits (FR-12.7): Pro, the configured ones, unless a test sets others.
  const billing = {
    limits: vi.fn(() => Promise.resolve({ plan: 'pro', limits: config.limits })),
  };
  const logs = new LogCapture();
  const clock = { now: () => NOW };
  const service = new ProxyService(
    repos,
    config,
    clock,
    createLogger('trace', logs),
    redis as unknown as Redis,
    limiter as unknown as RateLimiter,
    egress as unknown as EgressClient,
    dataKeys as unknown as DataKeyService,
    billing as unknown as BillingService,
    // FR-07.10: the real one, on the same egress stand-in (its own cases are in google-token.test).
    new GoogleTokenService(
      egress as unknown as EgressClient,
      clock,
      config,
      createLogger('trace', logs),
    ),
  );
  return {
    service,
    state,
    redis,
    limiter,
    egress,
    sent,
    dataKeys,
    billing,
    logs,
    config,
    respond: (r: Partial<EgressResponse>) => {
      upstream = { ...upstream, ...r };
    },
    call: (
      request: Partial<ProxyRequest['request']>,
      context: ProxyRequest['context'] = { type: 'instance', instanceId: INSTANCE },
    ) =>
      service.proxy(
        USER,
        {
          context,
          request: {
            method: 'GET',
            url: `https://${U}/x`,
            headers: [],
            body: null,
            bodyEncoding: 'text',
            cache: 0,
            ...request,
          },
        },
        'rid-1',
      ),
  };
}

async function code(p: Promise<unknown>): Promise<[number, string]> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return [e.status, e.code];
    throw e;
  }
  throw new Error('expected an AppError');
}

let t: ReturnType<typeof setup>;
beforeEach(() => {
  t = setup();
});

describe('ProxyService', () => {
  it('injects the bound secret, scrubs it from the response and records the call', async () => {
    const res = await t.call({ headers: [['authorization', 'Bearer {{secrets.TEST_TOKEN}}']] });
    expect(res).toMatchObject({
      status: 200,
      body: 'leaked:Bearer [redacted]',
      bodyEncoding: 'text',
      fromCache: false,
    });
    expect(t.sent[0]).toMatchObject({
      requestId: 'rid-1',
      url: `https://${U}/x`,
      headers: [['authorization', `Bearer ${TEST_SECRET}`]],
      allowedHosts: manifest.network,
      timeoutMs: t.config.limits.proxyTimeoutMs,
    });
    expect(t.state.logs).toMatchObject([
      { urlTemplate: `https://${U}/x`, status: 200, cacheHit: false, errorCode: null },
    ]);
    expect(t.redis.store.get(usageKey(USER.id, NOW))).toBe('1');
    expect(t.redis.slots(inflightKey(USER.id))).toBe(0);
    expect(t.state.touched).toEqual([[SECRET_ID]]);
    expect(t.logs.text()).not.toContain(TEST_SECRET);
  });

  it('checks in TDD order and never reaches egress on a refusal', async () => {
    const other = 'https://other.mock.dotpane.com/?t={{secrets.TEST_TOKEN}}';
    expect(await code(t.call({}, { type: 'instance', instanceId: PANE }))).toEqual([
      404,
      'NOT_FOUND',
    ]);
    expect(await code(t.call({ url: 'https://api.github.com/' }))).toEqual([
      403,
      'PROXY_HOST_NOT_ALLOWED',
    ]);
    expect(await code(t.call({ url: `https://${U}/{{secrets.lower}}` }))).toEqual([
      400,
      'PROXY_SECRET_UNKNOWN_SLOT',
    ]);
    expect(await code(t.call({ url: `https://${U}/{{secrets.NOPE}}` }))).toEqual([
      400,
      'PROXY_SECRET_UNKNOWN_SLOT',
    ]);
    expect(await code(t.call({ url: other }))).toEqual([403, 'PROXY_SECRET_HOST_MISMATCH']);
    t.state.secrets = [];
    expect(await code(t.call({ url: `https://${U}/{{secrets.TEST_TOKEN}}` }))).toEqual([
      409,
      'PROXY_SECRET_NOT_BOUND',
    ]);
    t.state.bindings = [];
    expect(await code(t.call({ url: `https://${U}/{{secrets.TEST_TOKEN}}` }))).toEqual([
      409,
      'PROXY_SECRET_NOT_BOUND',
    ]);
    expect(t.egress.fetch).not.toHaveBeenCalled();
    expect(t.limiter.slidingWindow).not.toHaveBeenCalled();
  });

  it('uses the draft manifest and preview bindings in preview context', async () => {
    const res = await t.call(
      { url: 'https://preview.mock.dotpane.com/' },
      { type: 'preview', paneId: PANE },
    );
    expect(res.status).toBe(200);
    expect(t.state.logs[0]).toMatchObject({ instanceId: null, paneId: PANE });
    t.state.draft = '{not json';
    expect(await code(t.call({}, { type: 'preview', paneId: PANE }))).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
    expect(await code(t.call({}, { type: 'preview', paneId: INSTANCE }))).toEqual([
      404,
      'NOT_FOUND',
    ]);
  });

  it('TC-PX-070 an answer is cached only when small, and an account only up to its hourly bytes (LR-44)', async () => {
    const auth: [string, string][] = [['authorization', 'Bearer {{secrets.TEST_TOKEN}}']];
    const answer = (body: Buffer) => {
      t.respond({ body: body.toString('base64') });
    };
    // 300 KB of text: not kept.
    answer(Buffer.alloc(300 * 1024, 'a'));
    await t.call({ cache: 60, headers: auth, url: `https://${U}/big` });
    expect((await t.call({ cache: 60, headers: auth, url: `https://${U}/big` })).fromCache).toBe(
      false,
    );
    // 60 KB of control bytes is 360 KB as stored JSON: not kept either.
    answer(Buffer.alloc(60 * 1024, 1));
    await t.call({ cache: 60, headers: auth, url: `https://${U}/ctl` });
    expect((await t.call({ cache: 60, headers: auth, url: `https://${U}/ctl` })).fromCache).toBe(
      false,
    );
    // A small one is kept, and counted against the account's hour.
    answer(Buffer.from('small'));
    await t.call({ cache: 60, headers: auth, url: `https://${U}/small` });
    expect((await t.call({ cache: 60, headers: auth, url: `https://${U}/small` })).fromCache).toBe(
      true,
    );
    const budget = cacheBytesKey(USER.id, NOW);
    expect(Number(t.redis.store.get(budget))).toBeGreaterThan(0);
    // Past the hour's budget, nothing more is kept.
    t.redis.store.set(budget, String(CACHE_BYTES_PER_HOUR));
    await t.call({ cache: 60, headers: auth, url: `https://${U}/late` });
    expect((await t.call({ cache: 60, headers: auth, url: `https://${U}/late` })).fromCache).toBe(
      false,
    );
  });

  it('TC-PX-072 answers from the cache have a daily budget in bytes per account (LR-46)', async () => {
    const auth: [string, string][] = [['authorization', 'Bearer {{secrets.TEST_TOKEN}}']];
    t.respond({ body: Buffer.from('cached').toString('base64') });
    await t.call({ cache: 60, headers: auth });
    expect((await t.call({ cache: 60, headers: auth })).fromCache).toBe(true);
    const day = Math.floor(NOW.getTime() / 86_400_000);
    t.redis.store.set(`cache-hit-bytes:${USER.id}:${String(day)}`, String(CACHE_HIT_BYTES_PER_DAY));
    const e = await t.call({ cache: 60, headers: auth }).catch((x: unknown) => x);
    expect(e).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
  });

  it('TC-PL-008 serves GET cache hits without egress or decryption, and counts only the hit', async () => {
    // With a secret: the user's own cache (a shared one is TC-PX-060's).
    const auth: [string, string][] = [['authorization', 'Bearer {{secrets.TEST_TOKEN}}']];
    await t.call({ cache: 30, headers: auth });
    const hit = await t.call({ cache: 30, headers: auth });
    expect(hit.fromCache).toBe(true);
    expect(t.egress.fetch).toHaveBeenCalledTimes(1);
    expect(t.dataKeys.dekFor).toHaveBeenCalledTimes(1); // the hit decrypts nothing
    expect(t.redis.store.get(usageHitsKey(USER.id, NOW))).toBe('1');
    // A cached answer is not one of the month's calls (FR-12.7): only the first call counts.
    expect(t.redis.store.get(usageKey(USER.id, NOW))).toBe('1');
    const keys = [...t.redis.store.keys()].filter((k) => k.startsWith('cache:'));
    expect(keys).toEqual([
      expect.stringMatching(new RegExp(`^cache:proxy:${USER.id}:[0-9a-f]{64}$`)),
    ]);
    // A corrupt entry is a miss; non-200s are never stored.
    t.redis.store.set(keys[0] ?? '', '{bad');
    expect((await t.call({ cache: 30, headers: auth })).fromCache).toBe(false);
    t.redis.clear();
    t.respond({ status: 500 });
    await t.call({ cache: 30, headers: auth });
    expect([...t.redis.store.keys()].some((k) => k.startsWith('cache:'))).toBe(false);
  });

  it("TC-PL-008 enforces the user's plan's quota, concurrency and per-minute limits (FR-12.7)", async () => {
    const free = { ...t.config.limits, proxyMonthly: 3000, proxyInflight: 3, proxyPerMinute: 10 };
    t.billing.limits.mockResolvedValue({ plan: 'free', limits: free });
    t.redis.store.set(usageKey(USER.id, NOW), '3000');
    expect(await code(t.call({}))).toEqual([429, 'QUOTA_EXCEEDED']);
    t.redis.store.set(usageKey(USER.id, NOW), '2999');
    t.redis.fill(inflightKey(USER.id), 3, NOW.getTime() + 60_000);
    expect(await code(t.call({}))).toEqual([429, 'RATE_LIMITED']);
    t.redis.clear();
    await t.call({});
    // (A request without a secret also counts against its host's budget: TC-PX-063.)
    expect(t.limiter.slidingWindow).toHaveBeenCalledWith(`rl:proxy:${USER.id}`, 10, 60_000);
  });

  it('TC-PL-012 on Free a call with a key is counted once and for all, and the rest by the month (OQ-136)', async () => {
    const auth: [string, string][] = [['authorization', 'Bearer {{secrets.TEST_TOKEN}}']];
    const free = { ...t.config.limits, proxyMonthly: 3000, proxyInflight: 3, proxyPerMinute: 10 };
    t.billing.limits.mockResolvedValue({ plan: 'free', limits: free });
    const once = usageOnceKey(USER.id);
    const month = usageKey(USER.id, NOW);
    // A call with a key is one of the 10,000 and not one of the month's; one without is the month's.
    await t.call({ headers: auth });
    expect([t.redis.store.get(once), t.redis.store.get(month)]).toEqual(['1', undefined]);
    await t.call({});
    expect([t.redis.store.get(once), t.redis.store.get(month)]).toEqual(['1', '1']);

    // Used up: a call with a key is refused and says what still runs. One without still goes.
    t.redis.store.set(once, String(FREE_ONCE.callsWithKeys));
    const refused = await t.call({ headers: auth }).catch((x: unknown) => x);
    expect(refused).toMatchObject({ status: 429, code: 'QUOTA_EXCEEDED' });
    expect((refused as AppError).message).toMatch(/Panes that need no key keep running/u);
    expect(t.redis.store.get(once)).toBe(String(FREE_ONCE.callsWithKeys));
    await t.call({});
    expect(t.redis.store.get(month)).toBe('2');

    // The two counts are apart: a full month stops calls without a key only.
    t.redis.store.set(once, String(FREE_ONCE.callsWithKeys - 1));
    t.redis.store.set(month, '3000');
    await t.call({ headers: auth });
    expect(await code(t.call({}))).toEqual([429, 'QUOTA_EXCEEDED']);

    // On a paid plan nothing is counted once: a call with a key is one of the month's.
    t.redis.clear();
    t.billing.limits.mockResolvedValue({ plan: 'pro', limits: t.config.limits });
    await t.call({ headers: auth });
    expect([t.redis.store.get(once), t.redis.store.get(month)]).toEqual([undefined, '1']);
  });

  it('TC-PX-071 a slot left by a call that never finished frees itself at its deadline (LR-45)', async () => {
    const key = inflightKey(USER.id);
    // A crash left every slot taken, deadlines in a second; a TV keeps asking meanwhile.
    t.redis.fill(key, t.config.limits.proxyInflight, NOW.getTime() + 1000);
    expect(await code(t.call({}))).toEqual([429, 'RATE_LIMITED']);
    expect(await code(t.call({}))).toEqual([429, 'RATE_LIMITED']);
    // Past the deadline the lost slots are gone, however often it was asked in between.
    t.redis.fill(key, t.config.limits.proxyInflight, NOW.getTime() - 1);
    await t.call({});
    expect(t.redis.slots(key)).toBe(0);
  });

  it('enforces quota and concurrency, and fails closed without Redis', async () => {
    t.redis.store.set(usageKey(USER.id, NOW), String(t.config.limits.proxyMonthly));
    expect(await code(t.call({}))).toEqual([429, 'QUOTA_EXCEEDED']);
    t.redis.clear();
    t.redis.fill(inflightKey(USER.id), t.config.limits.proxyInflight, NOW.getTime() + 60_000);
    expect(await code(t.call({}))).toEqual([429, 'RATE_LIMITED']);
    expect(t.redis.slots(inflightKey(USER.id))).toBe(t.config.limits.proxyInflight);
    t.redis.clear();
    t.redis.down = true;
    const e = await t.call({}).catch((x: unknown) => x);
    expect(e).toMatchObject({ status: 429, code: 'RATE_LIMITED', headers: { 'retry-after': '5' } });
    t.redis.down = false;
    t.limiter.slidingWindow.mockResolvedValueOnce({
      allowed: false,
      retryAfterSeconds: 9,
    });
    expect(await code(t.call({}))).toEqual([429, 'RATE_LIMITED']);
    // Refused by the window: the in-flight slot taken first is given back.
    expect(t.redis.slots(inflightKey(USER.id))).toBe(0);
    // Refused for concurrency: the per-minute window is never consulted.
    t.limiter.slidingWindow.mockClear();
    t.redis.fill(inflightKey(USER.id), t.config.limits.proxyInflight, NOW.getTime() + 60_000);
    expect(await code(t.call({}))).toEqual([429, 'RATE_LIMITED']);
    expect(t.limiter.slidingWindow).not.toHaveBeenCalled();
    expect(t.egress.fetch).not.toHaveBeenCalled();
  });

  it('bookkeeping failures never fail the call; last_used_at is debounced', async () => {
    t.redis.failOn = new Set(['zrem', 'set']);
    (t.state as { logs: unknown }).logs = {
      push: () => {
        throw new Error('db down');
      },
    };
    const res = await t.call({ url: `https://${U}/{{secrets.TEST_TOKEN}}`, cache: 5 });
    expect(res.status).toBe(200);
    expect(t.logs.text()).toContain('proxy cache store failed');
    expect(t.logs.text()).toContain('proxy in-flight release failed');
    expect(t.logs.text()).toContain('proxy log write failed');
    expect(t.logs.text()).not.toContain(TEST_SECRET);

    t = setup();
    await t.call({ url: `https://${U}/{{secrets.TEST_TOKEN}}` });
    await t.call({ url: `https://${U}/{{secrets.TEST_TOKEN}}` });
    expect(t.state.touched).toEqual([[SECRET_ID]]); // second call within the minute: no write
    t.redis.failOn = new Set(['exec', 'get']);
    await t.call({ url: `https://${U}/x` }).catch(() => undefined); // limits fail closed
    t.redis.failOn = new Set(['get']);
    expect(await code(t.call({ url: `https://${U}/{{secrets.TEST_TOKEN}}` }))).toEqual([
      429,
      'RATE_LIMITED',
    ]);
  });

  it('sends text bodies, base64-encodes binary responses, and treats bad cache entries as misses', async () => {
    t.respond({
      headers: [['content-type', 'application/octet-stream']],
      body: Buffer.from([0, 1, 2]).toString('base64'),
    });
    const res = await t.call({ method: 'POST', body: '{"t":"{{secrets.TEST_TOKEN}}"}' });
    expect([res.bodyEncoding, res.body]).toEqual(['base64', 'AAEC']);
    expect(Buffer.from(t.sent[0]?.body ?? '', 'base64').toString()).toBe(`{"t":"${TEST_SECRET}"}`);
    expect(t.state.logs[0]).toMatchObject({ responseBytes: 3 });
    await t.call({ cache: 30 });
    const key = [...t.redis.store.keys()].find((k) => k.startsWith('cache:')) ?? '';
    t.redis.store.set(key, '{"status":"wrong shape"}');
    expect((await t.call({ cache: 30 })).fromCache).toBe(false);
  });

  it('a garbled Redis reply or a non-Error failure is handled', async () => {
    t.redis.failOn = new Set(['garbled']);
    expect(await code(t.call({}))).toEqual([429, 'RATE_LIMITED']);
    t = setup();
    (t.state as { logs: unknown }).logs = {
      push: () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- a non-Error rejection
        throw 'plain string';
      },
    };
    expect((await t.call({})).status).toBe(200);
    expect(t.logs.entries().find((l) => l['msg'] === 'proxy log write failed')).toMatchObject({
      err: { name: 'string' },
    });
  });

  it('records failures with their error code and maps decryption problems', async () => {
    t.egress.fetch.mockRejectedValueOnce(new AppError(504, 'PROXY_TIMEOUT'));
    expect(await code(t.call({}))).toEqual([504, 'PROXY_TIMEOUT']);
    expect(t.state.logs).toMatchObject([{ status: null, errorCode: 'PROXY_TIMEOUT' }]);

    t.dataKeys.dekFor.mockRejectedValueOnce(new KmsUnavailableError('kms down'));
    await expect(t.call({ url: `https://${U}/{{secrets.TEST_TOKEN}}` })).rejects.toBeInstanceOf(
      KmsUnavailableError,
    );
    expect(t.state.logs.at(-1)).toMatchObject({ errorCode: 'INTERNAL' });

    // Ciphertext that fails authentication (SEC-16): 500 INTERNAL, nothing sent.
    const [row] = t.state.secrets as { authTag: Buffer }[];
    if (row === undefined) throw new Error('setup');
    row.authTag = Buffer.alloc(16);
    expect(await code(t.call({ url: `https://${U}/{{secrets.TEST_TOKEN}}` }))).toEqual([
      500,
      'INTERNAL',
    ]);
    expect(t.logs.text()).toContain('secret decryption failed');
    expect(t.egress.fetch).toHaveBeenCalledTimes(1);
  });

  it('TC-PX-077 only a call that left Dotpane is one of the month’s calls; every one is logged (LR-49)', async () => {
    const month = () => t.redis.store.get(usageKey(USER.id, NOW));
    for (const code of [
      'EGRESS_UNAVAILABLE',
      'PROXY_DNS_FAILED',
      'PROXY_BLOCKED_ADDRESS',
    ] as const) {
      t.egress.fetch.mockRejectedValueOnce(new AppError(502, code));
      await t.call({}).catch(() => undefined);
    }
    // Refused before egress: the key couldn't be decrypted.
    t.dataKeys.dekFor.mockRejectedValueOnce(new KmsUnavailableError('kms down'));
    await t.call({ url: `https://${U}/{{secrets.TEST_TOKEN}}` }).catch(() => undefined);
    expect(month()).toBeUndefined();
    expect(t.state.logs.map((l) => (l as { errorCode: string }).errorCode)).toEqual([
      'EGRESS_UNAVAILABLE',
      'PROXY_DNS_FAILED',
      'PROXY_BLOCKED_ADDRESS',
      'INTERNAL',
    ]);
    // Sent, then failed upstream: it counts, like an answer does.
    t.egress.fetch.mockRejectedValueOnce(new AppError(504, 'PROXY_TIMEOUT'));
    await t.call({}).catch(() => undefined);
    expect(month()).toBe('1');
    await t.call({});
    expect(month()).toBe('2');
  });
});

describe('shared answers for requests without a secret (SEC-28, SEC-19)', () => {
  const OTHER = { id: '0190a3c4-5b6d-7e8f-9a0b-000000000009' } as User;
  const as = (user: User, request: Partial<ProxyRequest['request']> = {}) =>
    t.service.proxy(
      user,
      {
        context: { type: 'instance', instanceId: INSTANCE },
        request: {
          method: 'GET',
          url: `https://${U}/price`,
          headers: [],
          body: null,
          bodyEncoding: 'text',
          cache: 0,
          ...request,
        },
      },
      'rid-shared',
    );
  const sharedKeys = () => [...t.redis.store.keys()].filter((k) => k.includes('cache:public:'));
  const hostBusy = () =>
    t.limiter.slidingWindow.mockImplementation((key: string) =>
      Promise.resolve(
        key.startsWith('rl:host:')
          ? { allowed: false as const, retryAfterSeconds: 5 }
          : { allowed: true as const },
      ),
    );

  it('TC-PX-060 one user’s cached answer serves another, under a key with no user in it', async () => {
    const first = await as(USER, { cache: 30 });
    const second = await as(OTHER, { cache: 30 });
    expect([first.fromCache, second.fromCache]).toEqual([false, true]);
    expect(second.body).toBe(first.body);
    expect(t.egress.fetch).toHaveBeenCalledTimes(1);
    expect(sharedKeys().sort()).toEqual([
      expect.stringMatching(/^cache:public:[0-9a-f]{64}$/),
      expect.stringMatching(/^stale:cache:public:[0-9a-f]{64}$/),
    ]);
    for (const k of sharedKeys()) expect(k).not.toContain(USER.id);
    // The other user's hit is a hit, not a call.
    expect(t.redis.store.get(usageHitsKey(OTHER.id, NOW))).toBe('1');
    expect(t.redis.store.get(usageKey(OTHER.id, NOW))).toBeUndefined();
  });

  it('TC-PX-061 a secret or a credential header is never shared', async () => {
    await as(USER, { cache: 30, headers: [['Authorization', 'Bearer typed-by-the-user']] });
    await as(USER, { cache: 30, headers: [['x-key', '{{secrets.TEST_TOKEN}}']] });
    expect(sharedKeys()).toEqual([]);
    const own = [...t.redis.store.keys()].filter((k) => k.startsWith(`cache:proxy:${USER.id}:`));
    expect(own).toHaveLength(2);
    // A different header value is a different key: nobody gets an answer meant for other headers.
    await as(USER, { cache: 30, headers: [['accept', 'text/csv']] });
    await as(OTHER, { cache: 30, headers: [['accept', 'application/json']] });
    expect(t.egress.fetch).toHaveBeenCalledTimes(4);
  });

  it('TC-PX-062 the same shared request in flight is asked for once', async () => {
    let release: (v: EgressResponse) => void = () => undefined;
    t.egress.fetch.mockImplementationOnce(
      (r: EgressRequest) =>
        new Promise<EgressResponse>((resolve) => {
          t.sent.push(r);
          release = resolve;
        }),
    );
    const a = as(USER);
    const b = as(OTHER);
    await vi.waitFor(() => {
      expect(t.egress.fetch).toHaveBeenCalledTimes(1);
    });
    release({
      status: 200,
      statusText: 'OK',
      headers: [['content-type', 'text/plain']],
      body: Buffer.from('42').toString('base64'),
      durationMs: 3,
      resolvedAddress: '93.184.216.34',
    });
    const [ra, rb] = await Promise.all([a, b]);
    expect(t.egress.fetch).toHaveBeenCalledTimes(1);
    expect([ra.body, rb.body]).toEqual(['42', '42']);
    expect([ra.fromCache, rb.fromCache].sort()).toEqual([false, true]);
    // A failed leader leaves the others to ask for themselves.
    t.egress.fetch.mockImplementationOnce(() =>
      Promise.reject(new AppError(504, 'PROXY_TIMEOUT', 'slow')),
    );
    const failed = as(USER);
    const after = as(OTHER);
    expect(await code(failed)).toEqual([504, 'PROXY_TIMEOUT']);
    expect((await after).status).toBe(200);
  });

  it('TC-PX-063 past the host’s budget: the last good answer, or 429', async () => {
    hostBusy();
    expect(await code(as(USER))).toEqual([429, 'RATE_LIMITED']);
    expect(t.egress.fetch).not.toHaveBeenCalled();
    t.limiter.slidingWindow.mockResolvedValue({ allowed: true });
    await as(USER, { cache: 30 });
    for (const k of sharedKeys()) if (k.startsWith('cache:')) t.redis.store.delete(k);
    hostBusy();
    const stale = await as(OTHER, { cache: 30 });
    expect(stale).toMatchObject({ status: 200, fromCache: true });
    expect(t.egress.fetch).toHaveBeenCalledTimes(1);
    expect(t.limiter.slidingWindow).toHaveBeenCalledWith(
      `rl:host:${U}`,
      t.config.limits.proxyPerHostPerMinute,
      60_000,
    );
    // The budget's store failing counts as busy (fail closed).
    t.limiter.slidingWindow.mockImplementation((key: string) =>
      key.startsWith('rl:host:')
        ? Promise.reject(new Error('down'))
        : Promise.resolve({ allowed: true }),
    );
    expect(
      (await as(USER, { url: `https://${U}/other` }).catch((e: unknown) => e)) instanceof AppError,
    ).toBe(true);
    // A request with a secret is the user's own business: no host budget.
    expect(
      (await t.call({ headers: [['authorization', 'Bearer {{secrets.TEST_TOKEN}}']] })).status,
    ).toBe(200);
  });

  it('TC-PX-064 the API failing: the last good shared answer instead of the error', async () => {
    await as(USER, { cache: 30 });
    for (const k of sharedKeys()) if (k.startsWith('cache:')) t.redis.store.delete(k);
    t.respond({ status: 503 });
    expect(await as(OTHER, { cache: 30 })).toMatchObject({ status: 200, fromCache: true });
    t.respond({ status: 429 });
    expect(await as(OTHER, { cache: 30 })).toMatchObject({ status: 200, fromCache: true });
    t.egress.fetch.mockImplementationOnce(() =>
      Promise.reject(new AppError(504, 'PROXY_TIMEOUT', 'slow')),
    );
    expect(await as(OTHER, { cache: 30 })).toMatchObject({ status: 200, fromCache: true });
    // The request's own fault isn't hidden.
    t.egress.fetch.mockImplementationOnce(() =>
      Promise.reject(new AppError(400, 'PROXY_URL_INVALID', 'bad')),
    );
    expect(await code(as(OTHER, { cache: 30 }))).toEqual([400, 'PROXY_URL_INVALID']);
    // Without a last good answer the API's answer passes through.
    t.redis.clear();
    expect(await as(OTHER, { cache: 30 })).toMatchObject({ status: 429, fromCache: false });
  });

  it('TC-PX-065 only small answers are kept as the last good one', async () => {
    // 300 KB: neither the last good copy nor, since LR-44, the cache itself keeps it.
    t.respond({ body: Buffer.alloc(300 * 1024, 'a').toString('base64') });
    await as(USER, { cache: 30 });
    expect(sharedKeys()).toEqual([]);
    // 100 KB: both.
    t.respond({ body: Buffer.alloc(100 * 1024, 'a').toString('base64') });
    await as(USER, { cache: 30 });
    expect(sharedKeys().sort()).toEqual([
      expect.stringMatching(/^cache:public:/),
      expect.stringMatching(/^stale:cache:public:/),
    ]);
  });
});
