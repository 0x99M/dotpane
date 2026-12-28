// TC-RL-010 (SEC-19): the general request limits, per user once signed in and per client IP on
// every route, leave out health checks; routes with tighter limits of their own get a looser
// per-user brake and the per-IP one (LR-37).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../testing/harness.ts';
import { actor } from '../testing/resources.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi({ env: { LIMIT_API_PER_MINUTE: '3', LIMIT_API_PER_MINUTE_PER_IP: '8' } });
});
afterAll(async () => {
  await t.close();
});

describe('general request limits (SEC-19)', () => {
  it('TC-RL-010 per user, then per IP; health checks are left out', async () => {
    const a = await actor(t, 'rl10-a');
    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) statuses.push((await a.call('GET', '/v1/canvases')).statusCode);
    expect(statuses).toEqual([200, 200, 200, 429]);
    const limited = await a.call('GET', '/v1/canvases');
    expect(limited.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    // Another user on the same address still has their own minute, until the address's runs out.
    const b = await actor(t, 'rl10-b');
    expect((await b.call('GET', '/v1/canvases')).statusCode).toBe(200);
    // The address has now made 6 counted requests; a public route counts too.
    expect((await t.request('GET', '/v1/auth/providers')).statusCode).toBe(200);
    expect((await t.request('GET', '/v1/auth/providers')).statusCode).toBe(200);
    expect((await t.request('GET', '/v1/auth/providers')).statusCode).toBe(429);
    // Health checks never count.
    for (let i = 0; i < 5; i += 1)
      expect((await t.request('GET', '/healthz')).statusCode).toBe(200);
    // A minute later both windows are open again.
    t.clock.advance(61_000);
    expect((await a.call('GET', '/v1/canvases')).statusCode).toBe(200);
  });

  it('TC-RL-012 the proxy and storage routes still count against the address, and a looser per-user brake (LR-37)', async () => {
    const own = await createTestApi({
      env: { LIMIT_API_PER_MINUTE: '3', LIMIT_API_PER_MINUTE_PER_IP: '1000' },
    });
    try {
      const a = await actor(own, 'rl12-a');
      // Four times the general per-user limit (3), on the storage routes and the proxy together.
      const statuses: number[] = [];
      for (let i = 0; i < 12; i += 1) {
        const res =
          i % 2 === 0
            ? await a.call('GET', '/v1/instances/00000000-0000-7000-8000-000000000000/storage')
            : await a.call('POST', '/v1/proxy', {});
        statuses.push(res.statusCode);
      }
      expect(statuses.filter((s) => s === 429)).toEqual([]);
      const past = await a.call('POST', '/v1/proxy', {});
      expect(past.statusCode).toBe(429);
      expect(past.json()).toMatchObject({ code: 'RATE_LIMITED' });
      // The general routes keep their own count.
      expect((await a.call('GET', '/v1/canvases')).statusCode).toBe(200);
    } finally {
      await own.close();
    }
    // And the address's brake applies to them too.
    const ip = await createTestApi({ env: { LIMIT_API_PER_MINUTE_PER_IP: '2' } });
    try {
      const b = await actor(ip, 'rl12-b');
      const statuses: number[] = [];
      for (let i = 0; i < 4; i += 1)
        statuses.push((await b.call('POST', '/v1/proxy', {})).statusCode);
      expect(statuses.at(-1)).toBe(429);
    } finally {
      await ip.close();
    }
  });
});
