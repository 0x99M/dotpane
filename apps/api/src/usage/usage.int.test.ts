// TC-US-001, TC-US-002 (FR-10.1): GET /usage through the real proxy stack (api → egress → mock
// upstream), with the injected clock deciding the month (UTC, OQ-41).
import { UsageByPaneResponseSchema, UsageResponseSchema } from '@dotpane/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import { disconnectRedis, reconnectRedis } from '../testing/harness.ts';
import {
  createProxyStack,
  MU,
  proxied,
  type ProxyFixture,
  type ProxyStack,
  proxyFixture,
} from '../testing/proxy-stack.ts';
import { actor, expectStatus } from '../testing/resources.ts';
import { RECENT_CALLS } from './usage.service.ts';

let s: ProxyStack;
beforeAll(async () => {
  // 60 calls in a test run well inside a minute.
  s = await createProxyStack({ env: { LIMIT_PROXY_PER_MINUTE: '100' } });
});
afterAll(async () => {
  await s.close();
});
beforeEach(async () => {
  await s.reset();
});

const at = (path: string) => `https://${MU}${path}`;

async function usage(f: Pick<ProxyFixture, 'a'>) {
  return UsageResponseSchema.parse(expectStatus(await f.a.call('GET', '/v1/usage'), 200));
}

async function call(f: ProxyFixture, request: Record<string, unknown>) {
  proxied(await f.proxy(request));
  s.t.clock.advance(1000);
}

describe('GET /usage (FR-10.1)', () => {
  it('TC-US-001 month totals, cache hits, and the last 50 calls newest first with templated URLs and pane names', async () => {
    s.t.clock.set(new Date('2026-11-15T12:00:00Z'));
    const f = await proxyFixture(s, 'us1');
    for (let n = 0; n < 48; n += 1) await call(f, { url: at(`/json?n=${String(n)}`) });
    await call(f, { url: at('/echo?k={{secrets.TEST_TOKEN}}') });
    for (let i = 0; i < 11; i += 1) await call(f, { url: at('/json?cached=1'), cache: 300 });

    const body = await usage(f);
    // 50 calls left Dotpane and 10 were answered from the cache, which aren't calls (FR-12.7).
    expect(body).toMatchObject({ month: '2026-11', proxyCalls: 50, cacheHits: 10, limit: 100_000 });
    expect(body.recent).toHaveLength(RECENT_CALLS);
    const times = body.recent.map((r) => Date.parse(r.at));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(body.recent.slice(0, 10).every((r) => r.cacheHit)).toBe(true);
    expect(body.recent[10]).toMatchObject({ cacheHit: false, urlTemplate: at('/json?cached=1') });
    expect(body.recent[11]).toMatchObject({
      method: 'GET',
      host: MU,
      status: 200,
      errorCode: null,
      urlTemplate: at('/echo?k={{secrets.TEST_TOKEN}}'),
    });
    expect(body.recent[12]?.urlTemplate).toBe(at('/json?n=47'));
    expect(body.recent.at(-1)?.urlTemplate).toBe(at('/json?n=10'));
    const pane = expectStatus<{ name: string }>(
      await f.a.call('GET', `/v1/panes/${f.paneId}`),
      200,
    );
    expect(new Set(body.recent.map((r) => r.paneName))).toEqual(new Set([pane.name]));
    expect(JSON.stringify(body)).not.toContain(TEST_SECRET);

    // Another user sees none of it.
    const other = await actor(s.t, 'us1-other');
    expect(await usage({ a: other })).toMatchObject({ proxyCalls: 0, cacheHits: 0, recent: [] });
  });

  it('TC-US-002 calls either side of a month change (UTC) count in their own months', async () => {
    s.t.clock.set(new Date('2026-11-30T23:59:59Z'));
    const f = await proxyFixture(s, 'us2');
    await call(f, { url: at('/json?side=before') });
    s.t.clock.set(new Date('2026-12-01T00:00:01Z'));
    await call(f, { url: at('/json?side=after') });

    s.t.clock.set(new Date('2026-12-01T00:00:05Z'));
    expect(await usage(f)).toMatchObject({ month: '2026-12', proxyCalls: 1 });
    s.t.clock.set(new Date('2026-11-30T23:59:59Z'));
    const november = await usage(f);
    expect(november).toMatchObject({ month: '2026-11', proxyCalls: 1 });
    // The list is every recent call, whatever its month.
    expect(november.recent.map((r) => r.urlTemplate)).toEqual([
      at('/json?side=after'),
      at('/json?side=before'),
    ]);
  });

  it('with Redis down, the totals come from the hourly rollup and the list still loads', async () => {
    s.t.clock.set(new Date('2026-10-10T10:00:00Z'));
    const f = await proxyFixture(s, 'us3');
    await call(f, { url: at('/json') });
    await s.t.database.db.execute(
      sql`insert into usage_monthly (user_id, month, proxy_calls, cache_hits) values (${f.a.userId}, '2026-10-01', 41, 7)`,
    );
    await disconnectRedis(s.t.redis);
    try {
      expect(await usage(f)).toMatchObject({ month: '2026-10', proxyCalls: 41, cacheHits: 7 });
      expect((await usage(f)).recent).toHaveLength(1);
    } finally {
      await reconnectRedis(s.t.redis);
    }
  });

  it("TC-US-003 the month's calls by pane: the busiest first, cache hits apart, a deleted pane under no name", async () => {
    s.t.clock.set(new Date('2026-11-15T12:00:00Z'));
    const busy = await proxyFixture(s, 'us3');
    const byPane = async (a = busy.a) =>
      UsageByPaneResponseSchema.parse(expectStatus(await a.call('GET', '/v1/usage/panes'), 200));
    // Last month's calls are not this month's.
    s.t.clock.set(new Date('2026-10-31T23:00:00Z'));
    await call(busy, { url: at('/json?old=1') });
    s.t.clock.set(new Date('2026-11-15T12:00:00Z'));
    for (let n = 0; n < 5; n += 1) await call(busy, { url: at(`/json?n=${String(n)}`) });
    for (let i = 0; i < 3; i += 1) await call(busy, { url: at('/json?cached=us3'), cache: 300 });
    const pane = expectStatus<{ name: string }>(
      await busy.a.call('GET', `/v1/panes/${busy.paneId}`),
      200,
    );

    const first = await byPane();
    expect(first.month).toBe('2026-11');
    // Six left Dotpane (five, and the first of the cached three); two were answered from the cache.
    expect(first.panes).toEqual([
      {
        paneId: busy.paneId,
        paneName: pane.name,
        gallerySlug: null,
        calls: 6,
        cacheHits: 2,
        firstCallAt: '2026-11-15T12:00:00.000Z',
      },
    ]);
    // Kept five minutes: a new call shows once that has passed.
    await call(busy, { url: at('/json?n=late') });
    expect((await byPane()).panes[0]?.calls).toBe(6);
    await s.t.redis.del(`usage-panes:${busy.a.userId}:202611`);
    expect((await byPane()).panes[0]?.calls).toBe(7);

    // Another user sees none of it (SEC-11).
    const other = await actor(s.t, 'us3-other');
    expect((await byPane(other)).panes).toEqual([]);

    // A deleted pane keeps its count, under no name and no id.
    expectStatus(await busy.a.call('DELETE', `/v1/instances/${busy.instanceId}`), 204);
    expectStatus(await busy.a.call('DELETE', `/v1/panes/${busy.paneId}`), 204);
    await s.t.redis.del(`usage-panes:${busy.a.userId}:202611`);
    expect((await byPane()).panes).toEqual([
      expect.objectContaining({ paneId: null, paneName: null, calls: 7, cacheHits: 2 }),
    ]);
    expect(JSON.stringify(await byPane())).not.toContain(TEST_SECRET);
  });

  it('a call from a pane that was since deleted shows no pane name', async () => {
    s.t.clock.set(new Date('2026-09-09T09:00:00Z'));
    const f = await proxyFixture(s, 'us4');
    await call(f, { url: at('/json') });
    expectStatus(await f.a.call('DELETE', `/v1/instances/${f.instanceId}`), 204);
    expectStatus(await f.a.call('DELETE', `/v1/panes/${f.paneId}`), 204);
    expect((await usage(f)).recent).toEqual([expect.objectContaining({ paneName: null })]);
  });
});
