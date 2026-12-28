import { describe, expect, it } from 'vitest';

import { testEnv } from '../testing/env.ts';
import { ConfigError, loadConfig } from './env.ts';

function problems(env: Record<string, string | undefined>): readonly string[] {
  try {
    loadConfig(env);
  } catch (e) {
    if (e instanceof ConfigError) return e.problems;
    throw e;
  }
  return [];
}

describe('loadConfig (TDD §14)', () => {
  it('accepts the test environment and applies defaults', () => {
    const c = loadConfig(
      testEnv({
        PORT: undefined,
        LOG_LEVEL: '',
        SIGNUP_MODE: undefined,
        TRUSTED_PROXY_HOPS: undefined,
      }),
    );
    expect(c.port).toBe(4000);
    expect(c.logLevel).toBe('info');
    expect(c.signupMode).toBe('invite');
    expect(c.trustedProxyHops).toBe(0);
    expect(c.email).toEqual({
      transport: 'smtp',
      smtpUrl: 'smtp://localhost:1025',
      from: 'Dotpane <login@dotpane.com>',
    });
    expect(c.kms.provider).toBe('local');
    expect(c.github?.clientId).toBe('gh-test-client');
    expect(c.egressSecret).toHaveLength(32);
    expect(c.egressSecretPrevious).toBeUndefined();
    expect(c.limits.magicLinksPerHour).toBe(5);
  });

  it('defaults DEPLOY_ENV to local outside production', () => {
    expect(loadConfig(testEnv({ DEPLOY_ENV: undefined })).deployEnv).toBe('local');
  });

  it('TC-CFG-001 names each missing variable and never prints a value', () => {
    const env = testEnv();
    for (const name of [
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
    ]) {
      const found = problems({ ...env, [name]: undefined });
      expect(found, name).toContain(`${name} is required`);
      const text = found.join('\n');
      const values = Object.values(env).filter((v): v is string => v !== undefined && v.length > 3);
      for (const value of values) expect(text).not.toContain(value);
    }
  });

  it('reports malformed values by name only', () => {
    const bad = {
      NODE_ENV: 'staging',
      APP_ORIGIN: 'https://app.dotpane.com/path',
      USERCONTENT_ORIGIN: 'ftp://x',
      DATABASE_URL: 'mysql://db/x',
      REDIS_URL: 'http://r',
      EGRESS_URL: 'ftp://e',
      EGRESS_SHARED_SECRET: 'abcd',
      AUTH_COOKIE_SECRET: 'zz'.repeat(32),
      KMS_PROVIDER: 'aws',
      PORT: '70000',
      SMTP_URL: 'http://mail',
      TRUSTED_PROXY_HOPS: '9',
    };
    const found = problems(testEnv(bad));
    for (const name of Object.keys(bad)) expect(found, name).toContain(`${name} is invalid`);
    expect(found.join('\n')).not.toContain('app.dotpane.com');
  });

  it('TC-CFG-001 unparsable URLs are reported by name, not thrown with the value', () => {
    const secretish = 'postgres://user:dp_test_secret_value_7f3a9c2e@';
    for (const value of ['', 'not a url', secretish, 'http://[::1']) {
      const found = problems(
        testEnv({
          DATABASE_URL: value,
          REDIS_URL: value,
          EGRESS_URL: value,
          APP_ORIGIN: value,
          USERCONTENT_ORIGIN: value,
          SMTP_URL: value === '' ? 'not a url' : value,
        }),
      ).join('\n');
      for (const name of ['DATABASE_URL', 'REDIS_URL', 'EGRESS_URL', 'APP_ORIGIN', 'SMTP_URL'])
        expect(found, `${name} ${JSON.stringify(value)}`).toMatch(
          new RegExp(`${name} is (invalid|required)`),
        );
      expect(found).not.toContain('dp_test_secret_value');
    }
  });

  it('TC-CFG-005 invalid LIMIT_* override is a config error naming the variable', () => {
    expect(problems(testEnv({ LIMIT_PROXY_PER_MINUTE: 'abc' }))).toEqual([
      'LIMIT_PROXY_PER_MINUTE must be a positive integer',
    ]);
    expect(loadConfig(testEnv({ LIMIT_MAGIC_LINKS_PER_HOUR: '9' })).limits.magicLinksPerHour).toBe(
      9,
    );
  });

  it('TC-CFG-006 auth and egress secrets must be ≥ 32 bytes of hex', () => {
    expect(problems(testEnv({ AUTH_COOKIE_SECRET: undefined }))).toContain(
      'AUTH_COOKIE_SECRET is required',
    );
    expect(problems(testEnv({ AUTH_COOKIE_SECRET: 'ab'.repeat(31) }))).toContain(
      'AUTH_COOKIE_SECRET is invalid',
    );
    expect(problems(testEnv({ EGRESS_SHARED_SECRET: 'ab'.repeat(31) }))).toContain(
      'EGRESS_SHARED_SECRET is invalid',
    );
    expect(problems(testEnv({ EGRESS_SHARED_SECRET_PREVIOUS: 'ab'.repeat(31) }))).toContain(
      'EGRESS_SHARED_SECRET_PREVIOUS is invalid',
    );
    expect(
      loadConfig(testEnv({ EGRESS_SHARED_SECRET_PREVIOUS: 'ab'.repeat(32) })).egressSecretPrevious,
    ).toHaveLength(32);
  });

  describe('boot guards (SEC-10)', () => {
    const production = {
      NODE_ENV: 'production',
      DEPLOY_ENV: 'production',
      APP_ORIGIN: 'https://app.dotpane.com',
      EGRESS_URL: 'https://egress.example.com',
      KMS_PROVIDER: 'infisical',
      LOCAL_KEK: undefined,
      INFISICAL_URL: 'http://infisical.railway.internal:8080',
      INFISICAL_CLIENT_ID: 'id',
      INFISICAL_CLIENT_SECRET: 'not-a-real-value',
      INFISICAL_KMS_KEY_ID: 'key',
      SMTP_URL: undefined,
      RESEND_API_KEY: 're_test',
    };

    it('a production configuration boots', () => {
      const c = loadConfig(testEnv(production));
      expect(c.kms.provider).toBe('infisical');
      expect(c.email.transport).toBe('resend');
    });

    it('TC-CFG-002 KMS_PROVIDER=local or LOCAL_KEK in production is refused', () => {
      expect(
        problems(testEnv({ ...production, KMS_PROVIDER: 'local', LOCAL_KEK: 'ab'.repeat(32) })),
      ).toEqual(
        expect.arrayContaining([
          'KMS_PROVIDER=local is not allowed when NODE_ENV=production (SEC-10)',
          'LOCAL_KEK must not be set when NODE_ENV=production (SEC-10)',
        ]),
      );
      expect(problems(testEnv({ ...production, LOCAL_KEK: 'ab'.repeat(32) }))).toEqual([
        'LOCAL_KEK must not be set when NODE_ENV=production (SEC-10)',
      ]);
    });

    it('TC-CFG-004 SMTP_URL with DEPLOY_ENV=production is refused (OQ-48)', () => {
      expect(problems(testEnv({ ...production, SMTP_URL: 'smtp://mailpit:1025' }))).toEqual([
        'SMTP_URL is not allowed when DEPLOY_ENV=production (SEC-10)',
      ]);
      // Staging may use it.
      expect(
        loadConfig(
          testEnv({ ...production, DEPLOY_ENV: 'staging', SMTP_URL: 'smtp://mailpit:1025' }),
        ).email.transport,
      ).toBe('smtp');
    });

    it('production needs DEPLOY_ENV, https and consistent NODE_ENV', () => {
      expect(problems(testEnv({ ...production, DEPLOY_ENV: undefined }))).toEqual([
        'DEPLOY_ENV is required when NODE_ENV=production',
      ]);
      expect(problems(testEnv({ ...production, APP_ORIGIN: 'http://app.dotpane.com' }))).toEqual([
        'APP_ORIGIN must be https when NODE_ENV=production',
      ]);
      // LR-49: keys travel to egress in the body.
      expect(problems(testEnv({ ...production, EGRESS_URL: 'http://egress.example.com' }))).toEqual(
        ['EGRESS_URL must be https when DEPLOY_ENV=production'],
      );
      expect(
        problems(
          testEnv({
            DEPLOY_ENV: 'production',
            SMTP_URL: undefined,
            RESEND_API_KEY: 'x',
            EGRESS_URL: 'https://egress.example.com',
          }),
        ),
      ).toEqual(['DEPLOY_ENV=production requires NODE_ENV=production']);
    });
  });

  it('KMS, GitHub and email settings must be complete', () => {
    expect(problems(testEnv({ LOCAL_KEK: undefined }))).toEqual([
      'LOCAL_KEK is required when KMS_PROVIDER=local',
    ]);
    expect(problems(testEnv({ KMS_PROVIDER: 'infisical', LOCAL_KEK: undefined }))).toEqual([
      'INFISICAL_URL is required when KMS_PROVIDER=infisical',
      'INFISICAL_CLIENT_ID is required when KMS_PROVIDER=infisical',
      'INFISICAL_CLIENT_SECRET is required when KMS_PROVIDER=infisical',
      'INFISICAL_KMS_KEY_ID is required when KMS_PROVIDER=infisical',
    ]);
    expect(problems(testEnv({ GITHUB_CLIENT_SECRET: undefined }))).toEqual([
      'GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must be set together',
    ]);
    expect(
      loadConfig(testEnv({ GITHUB_CLIENT_ID: undefined, GITHUB_CLIENT_SECRET: undefined })).github,
    ).toBeUndefined();
    expect(problems(testEnv({ SMTP_URL: undefined }))).toEqual([
      'RESEND_API_KEY is required (or SMTP_URL outside production)',
    ]);
    // LR-78: __Host-dp_session can't carry a Domain, so the setting is refused.
    expect(problems(testEnv({ SESSION_COOKIE_DOMAIN: 'dotpane.com' }))).toEqual([
      'SESSION_COOKIE_DOMAIN must not be set: the session cookie is host-only (SEC-12)',
    ]);
  });

  it('TC-BIL-013 PADDLE_* are all set or none; values are checked and never echoed', () => {
    const paddle = {
      PADDLE_ENV: 'sandbox',
      PADDLE_API_KEY: 'pdl_sdbx_apikey_unused-in-this-test',
      PADDLE_WEBHOOK_SECRET: 'pdl_ntfset_unused-in-this-test',
      PADDLE_PRICE_MONTHLY: 'pri_01monthly000000000000000a',
      PADDLE_PRICE_YEARLY: 'pri_01yearly0000000000000000a',
      PADDLE_PRICE_MAX_MONTHLY: 'pri_01maxmonthly0000000000000a',
      PADDLE_PRICE_MAX_YEARLY: 'pri_01maxyearly00000000000000a',
      PADDLE_PRICE_ULTRA_MONTHLY: 'pri_01ultramonthly00000000000a',
      PADDLE_PRICE_ULTRA_YEARLY: 'pri_01ultrayearly000000000000a',
    };
    expect(loadConfig(testEnv()).billing).toBeUndefined();
    expect(loadConfig(testEnv(paddle)).billing).toEqual({
      environment: 'sandbox',
      apiKey: paddle.PADDLE_API_KEY,
      webhookSecret: paddle.PADDLE_WEBHOOK_SECRET,
      prices: {
        pro: { month: paddle.PADDLE_PRICE_MONTHLY, year: paddle.PADDLE_PRICE_YEARLY },
        max: { month: paddle.PADDLE_PRICE_MAX_MONTHLY, year: paddle.PADDLE_PRICE_MAX_YEARLY },
        ultra: {
          month: paddle.PADDLE_PRICE_ULTRA_MONTHLY,
          year: paddle.PADDLE_PRICE_ULTRA_YEARLY,
        },
      },
      checkoutUrl: 'https://dotpane.com/checkout',
    });
    expect(problems(testEnv({ ...paddle, PADDLE_WEBHOOK_SECRET: undefined }))).toEqual([
      'PADDLE_* variables must be set together; missing: PADDLE_WEBHOOK_SECRET',
    ]);
    expect(problems(testEnv({ PADDLE_API_KEY: 'pdl_sdbx_apikey_x' }))).toEqual([
      'PADDLE_* variables must be set together; missing: PADDLE_ENV, PADDLE_WEBHOOK_SECRET, PADDLE_PRICE_MONTHLY, PADDLE_PRICE_YEARLY, PADDLE_PRICE_MAX_MONTHLY, PADDLE_PRICE_MAX_YEARLY, PADDLE_PRICE_ULTRA_MONTHLY, PADDLE_PRICE_ULTRA_YEARLY',
    ]);
    const bad = problems(
      testEnv({ ...paddle, PADDLE_ENV: 'live', PADDLE_PRICE_YEARLY: 'price-secretish' }),
    );
    expect(bad).toEqual(['PADDLE_ENV is invalid', 'PADDLE_PRICE_YEARLY is invalid']);
    expect(bad.join('\n')).not.toContain('secretish');
    const differ = ['the six PADDLE_PRICE_* variables (Pro, Max and Ultra) must all differ'];
    expect(
      problems(testEnv({ ...paddle, PADDLE_PRICE_YEARLY: paddle.PADDLE_PRICE_MONTHLY })),
    ).toEqual(differ);
    // Max reusing a Pro price would make every Pro subscriber a Max subscriber.
    expect(
      problems(testEnv({ ...paddle, PADDLE_PRICE_MAX_YEARLY: paddle.PADDLE_PRICE_YEARLY })),
    ).toEqual(differ);
    // Nor Ultra a Max price (FR-12.8).
    expect(
      problems(testEnv({ ...paddle, PADDLE_PRICE_ULTRA_MONTHLY: paddle.PADDLE_PRICE_MAX_MONTHLY })),
    ).toEqual(differ);
    expect(problems(testEnv({ ...paddle, PADDLE_PRICE_ULTRA_YEARLY: undefined }))).toEqual([
      'PADDLE_* variables must be set together; missing: PADDLE_PRICE_ULTRA_YEARLY',
    ]);
    expect(problems(testEnv({ ...paddle, PADDLE_PRICE_MAX_MONTHLY: undefined }))).toEqual([
      'PADDLE_* variables must be set together; missing: PADDLE_PRICE_MAX_MONTHLY',
    ]);
    expect(
      problems(testEnv({ ...paddle, PADDLE_CHECKOUT_URL: 'http://dotpane.com/checkout' })),
    ).toEqual(['PADDLE_CHECKOUT_URL is invalid']);
    expect(
      loadConfig(testEnv({ ...paddle, PADDLE_CHECKOUT_URL: 'https://example.test/checkout' }))
        .billing?.checkoutUrl,
    ).toBe('https://example.test/checkout');
  });
});
