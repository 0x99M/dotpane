// TEST-PLAN §3.14: the api process refuses to start on bad configuration (TC-CFG-001/005/006).
// These run the real entry point on plain Node; it exits before touching any dependency.
import { describe, expect, it } from 'vitest';

import { testEnv } from '../testing/env.ts';
import { boot } from '../testing/boot.ts';

const REQUIRED = [
  'NODE_ENV',
  'APP_ORIGIN',
  'USERCONTENT_ORIGIN',
  'DATABASE_URL',
  'REDIS_URL',
  'EGRESS_URL',
  'EGRESS_SHARED_SECRET',
  'AUTH_COOKIE_SECRET',
  'KMS_PROVIDER',
  'EMAIL_FROM',
];

describe('api boot configuration', () => {
  it('TC-CFG-001 each required variable missing → exit non-zero, named, no values printed', async () => {
    const env = testEnv();
    const values = Object.values(env).filter((v): v is string => v !== undefined && v.length > 3);
    const runs = await Promise.all(REQUIRED.map((name) => boot({ ...env, [name]: undefined })));
    runs.forEach((r, i) => {
      const name = REQUIRED[i] ?? '';
      expect(r.code, name).not.toBe(0);
      expect(r.stderr, name).toContain(`${name} is required`);
      for (const v of values) expect(r.stderr + r.stdout, name).not.toContain(v);
    });
  });

  it('TC-CFG-005 a non-numeric LIMIT_* stops the boot', async () => {
    const r = await boot(testEnv({ LIMIT_PROXY_PER_MINUTE: 'abc' }));
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain('LIMIT_PROXY_PER_MINUTE must be a positive integer');
  });

  it('TC-CFG-006 missing or short AUTH_COOKIE_SECRET, short EGRESS_SHARED_SECRET → exit non-zero', async () => {
    const short = 'ab'.repeat(16);
    const runs = await Promise.all([
      boot(testEnv({ AUTH_COOKIE_SECRET: undefined })),
      boot(testEnv({ AUTH_COOKIE_SECRET: short })),
      boot(testEnv({ EGRESS_SHARED_SECRET: short })),
    ]);
    expect(runs.map((r) => r.code !== 0)).toEqual([true, true, true]);
    expect(runs[0].stderr).toContain('AUTH_COOKIE_SECRET is required');
    expect(runs[1].stderr).toContain('AUTH_COOKIE_SECRET is invalid');
    expect(runs[2].stderr).toContain('EGRESS_SHARED_SECRET is invalid');
    for (const r of runs) expect(r.stderr).not.toContain(short);
  });
});
