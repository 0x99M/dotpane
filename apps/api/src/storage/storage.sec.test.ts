// TC-STO-003 and TC-STO-005 (SEC-19, OQ-39): the storage write limit, and failing closed.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createTestApi,
  disconnectRedis,
  reconnectRedis,
  type TestApi,
} from '../testing/harness.ts';
import { actor, countRows, expectStatus } from '../testing/resources.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi({ env: { LIMIT_STORAGE_WRITES_PER_MINUTE: '5' } });
});
afterAll(async () => {
  await t.close();
});

async function setup(label: string) {
  const a = await actor(t, label);
  const c = await a.canvas();
  const pane = await a.pane();
  const inst = await a.instance(c.id, pane.id);
  return { a, inst, url: (key: string) => `/v1/instances/${inst.id}/storage/${key}` };
}

describe('storage write rate (FR-09.2)', () => {
  it('TC-STO-003 the write after the per-minute limit is RATE_LIMITED, until the window slides', async () => {
    const { a, url } = await setup('sto3');
    // Another user hammering this instance id gets 404s and spends none of its budget.
    const b = await actor(t, 'sto3-b');
    for (let i = 0; i < 10; i += 1)
      expect((await b.call('PUT', url('k'), { value: i })).statusCode).toBe(404);

    for (let i = 0; i < 4; i += 1) expectStatus(await a.call('PUT', url('k'), { value: i }), 204);
    expectStatus(await a.call('DELETE', url('k')), 204); // removes are writes too
    const limited = await a.call('PUT', url('k'), { value: 'no' });
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    // Reads are not limited.
    expect((await a.call('GET', url('k'))).statusCode).toBe(404);

    t.clock.advance(60_001);
    expectStatus(await a.call('PUT', url('k'), { value: 'later' }), 204);
  });

  it('TC-STO-005 fails closed while Redis is unavailable: RATE_LIMITED and nothing written', async () => {
    const { a, inst, url } = await setup('sto5');
    await disconnectRedis(t.redis);
    try {
      const res = await a.call('PUT', url('k'), { value: 1 });
      expect(res.statusCode).toBe(429);
      expect(res.json()).toMatchObject({ code: 'RATE_LIMITED' });
      expect(res.headers['retry-after']).toBe('5');
      expect((await a.call('DELETE', url('k'))).statusCode).toBe(429);
      expect(await countRows(t, 'instance_storage', 'instance_id = $1', [inst.id])).toBe(0);
    } finally {
      await reconnectRedis(t.redis);
    }
    expectStatus(await a.call('PUT', url('k'), { value: 1 }), 204);
  });
});
