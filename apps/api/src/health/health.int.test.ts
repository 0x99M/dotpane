import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../testing/harness.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

describe('health (FR-11.1)', () => {
  it('TC-HL-001 GET /healthz → 200 without a session', async () => {
    const res = await t.request('GET', '/healthz');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('TC-HL-002 /readyz reports ok/fail per dependency and nothing else', async () => {
    const ok = await t.request('GET', '/readyz');
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({
      status: 'ok',
      checks: { postgres: 'ok', redis: 'ok', kms: 'ok', egress: 'ok' },
    });

    const original = { ...t.readiness };
    t.readiness['redis'] = () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.7:6379'));
    t.readiness['kms'] = () => Promise.resolve(false);
    t.readiness['egress'] = () => new Promise(() => undefined); // hangs → times out
    try {
      const fail = await t.request('GET', '/readyz');
      expect(fail.statusCode).toBe(503);
      expect(fail.json()).toEqual({
        status: 'fail',
        checks: { postgres: 'ok', redis: 'fail', kms: 'fail', egress: 'fail' },
      });
      expect(fail.body).not.toMatch(/ECONNREFUSED|10\.0\.0\.7/);
    } finally {
      Object.assign(t.readiness, original);
    }
  });
});
