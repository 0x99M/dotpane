// The api's test environment (no containers; safe for unit tests).
import { sha256Hex } from '@dotpane/crypto';

export const APP_ORIGIN = 'http://localhost:3000';
/** Derived at runtime so no key-shaped literal is committed (gitleaks). */
export const testKey = (label: string) => sha256Hex(`dotpane-api-test:${label}`);

/** Valid test environment; every value is a throwaway. */
export function testEnv(
  overrides: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  return {
    NODE_ENV: 'test',
    DEPLOY_ENV: 'ci',
    LOG_LEVEL: 'info',
    APP_ORIGIN,
    USERCONTENT_ORIGIN: 'http://localhost:4100',
    DATABASE_URL: 'postgres://dotpane@localhost:5432/dotpane',
    REDIS_URL: 'redis://localhost:6379',
    EGRESS_URL: 'http://localhost:4200',
    EGRESS_SHARED_SECRET: testKey('egress'),
    AUTH_COOKIE_SECRET: testKey('cookie'),
    KMS_PROVIDER: 'local',
    LOCAL_KEK: testKey('kek'),
    EMAIL_FROM: 'Dotpane <login@dotpane.com>',
    SMTP_URL: 'smtp://localhost:1025',
    GITHUB_CLIENT_ID: 'gh-test-client',
    GITHUB_CLIENT_SECRET: testKey('github').slice(0, 40),
    SIGNUP_MODE: 'invite',
    TRUSTED_PROXY_HOPS: '1',
    // Every test request comes from one address and a few users: the general limits (SEC-19)
    // would trip on the suites' own volume. TC-RL-010 sets them small to check them.
    LIMIT_API_PER_MINUTE: '1000000',
    LIMIT_API_PER_MINUTE_PER_IP: '1000000',
    ...overrides,
  };
}
