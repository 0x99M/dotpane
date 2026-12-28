// TEST-PLAN §3.14: SEC-10 boot guards on the real entry point (TC-CFG-002, TC-CFG-004).
import { describe, expect, it } from 'vitest';

import { testEnv } from '../testing/env.ts';
import { boot } from '../testing/boot.ts';

const production = testEnv({
  NODE_ENV: 'production',
  DEPLOY_ENV: 'production',
  APP_ORIGIN: 'https://app.dotpane.com',
  KMS_PROVIDER: 'infisical',
  LOCAL_KEK: undefined,
  INFISICAL_URL: 'http://infisical.invalid:8080',
  INFISICAL_CLIENT_ID: 'id',
  INFISICAL_CLIENT_SECRET: 'unused-in-this-test',
  INFISICAL_KMS_KEY_ID: 'key',
  SMTP_URL: undefined,
  RESEND_API_KEY: 're_unused',
});

describe('SEC-10 boot guards', () => {
  it('TC-CFG-002 the local key provider is refused in production', async () => {
    const [local, kek] = await Promise.all([
      boot({ ...production, KMS_PROVIDER: 'local', LOCAL_KEK: 'ab'.repeat(32) }),
      boot({ ...production, LOCAL_KEK: 'ab'.repeat(32) }),
    ]);
    expect(local.code).not.toBe(0);
    expect(local.stderr).toContain(
      'KMS_PROVIDER=local is not allowed when NODE_ENV=production (SEC-10)',
    );
    expect(kek.code).not.toBe(0);
    expect(kek.stderr).toContain('LOCAL_KEK must not be set when NODE_ENV=production (SEC-10)');
  });

  it('TC-CFG-004 the SMTP (Mailpit) transport is refused with DEPLOY_ENV=production', async () => {
    const r = await boot({ ...production, SMTP_URL: 'smtp://mailpit:1025' });
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain('SMTP_URL is not allowed when DEPLOY_ENV=production (SEC-10)');
  });
});
