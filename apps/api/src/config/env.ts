// api configuration (TDD §14). Validated once at boot; any problem exits non-zero with the
// variable *names* only, never their values (TC-CFG-001). Boot guards keep dev/test-only
// switches out of production (SEC-10, TC-CFG-002, TC-CFG-004).
import {
  BILLING,
  type BillingPeriod,
  type BillingPlan,
  type Limits,
  LimitConfigError,
  loadLimits,
} from '@dotpane/shared';
import { base32Decode } from '@dotpane/crypto';
import * as z from 'zod';

export type Env = Readonly<Record<string, string | undefined>>;

export class ConfigError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

/**
 * zod 4 still runs a refinement after `z.url()` has failed, so the URL is parsed here without
 * throwing. A thrown TypeError would crash the boot with the raw value in it (TC-CFG-001).
 */
function parseUrl(v: string): URL | undefined {
  try {
    return new URL(v);
  } catch {
    return undefined;
  }
}
const urlWithProtocol = (protocol: RegExp) =>
  z.url().refine((v) => protocol.test(parseUrl(v)?.protocol ?? ''));
const origin = z.url().refine((v) => {
  const u = parseUrl(v);
  return u !== undefined && /^https?:$/.test(u.protocol) && u.origin === v;
});
const hexKey = z.string().regex(/^(?:[0-9a-fA-F]{2}){32,}$/); // ≥ 32 bytes, hex
const nonEmpty = z.string().trim().min(1);
const priceId = z.string().regex(/^pri_[a-z0-9]{10,64}$/);
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  /** Which deployment this is; required in production so the SEC-10 guards can key on it (OQ-48). */
  DEPLOY_ENV: optional(z.enum(['local', 'ci', 'dev', 'staging', 'production'])),
  PORT: optional(z.coerce.number().int().min(1).max(65535)),
  LOG_LEVEL: optional(z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])),
  APP_ORIGIN: origin,
  USERCONTENT_ORIGIN: origin,
  DATABASE_URL: urlWithProtocol(/^postgres(ql)?:$/),
  REDIS_URL: urlWithProtocol(/^rediss?:$/),
  EGRESS_URL: urlWithProtocol(/^https?:$/),
  EGRESS_SHARED_SECRET: hexKey,
  EGRESS_SHARED_SECRET_PREVIOUS: optional(hexKey),
  /** Signs the short-lived GitHub OAuth state cookie (OQ-09). */
  AUTH_COOKIE_SECRET: hexKey,
  KMS_PROVIDER: z.enum(['infisical', 'local']),
  INFISICAL_URL: optional(z.url()),
  INFISICAL_CLIENT_ID: optional(nonEmpty),
  INFISICAL_CLIENT_SECRET: optional(nonEmpty),
  INFISICAL_KMS_KEY_ID: optional(nonEmpty),
  LOCAL_KEK: optional(z.string().regex(/^[0-9a-fA-F]{64}$/)),
  SESSION_COOKIE_DOMAIN: optional(z.string().regex(/^[a-z0-9.-]+$/)),
  GITHUB_CLIENT_ID: optional(nonEmpty),
  GITHUB_CLIENT_SECRET: optional(nonEmpty),
  EMAIL_FROM: nonEmpty,
  RESEND_API_KEY: optional(nonEmpty),
  SMTP_URL: optional(urlWithProtocol(/^smtps?:$/)),
  SIGNUP_MODE: optional(z.enum(['invite', 'open'])),
  /**
   * The operator desk (SEC-36): `address:SECRET` pairs, separated by commas. The secret is the
   * base32 text an authenticator app was given (`operator new`). Unset: the desk does not exist.
   */
  OPERATORS: optional(nonEmpty),
  /** Proxies we trust to append to X-Forwarded-For, counted from the right (OQ-08). */
  TRUSTED_PROXY_HOPS: optional(z.coerce.number().int().min(0).max(5)),
  /** Payments (OQ-83). All five are set together, or none and the app sells nothing. */
  PADDLE_ENV: optional(z.enum(['sandbox', 'production'])),
  PADDLE_API_KEY: optional(nonEmpty),
  PADDLE_WEBHOOK_SECRET: optional(nonEmpty),
  PADDLE_PRICE_MONTHLY: optional(priceId),
  PADDLE_PRICE_YEARLY: optional(priceId),
  PADDLE_PRICE_MAX_MONTHLY: optional(priceId),
  PADDLE_PRICE_MAX_YEARLY: optional(priceId),
  PADDLE_PRICE_ULTRA_MONTHLY: optional(priceId),
  PADDLE_PRICE_ULTRA_YEARLY: optional(priceId),
  /** The site page that opens Paddle's checkout (SITE-P17). */
  PADDLE_CHECKOUT_URL: optional(urlWithProtocol(/^https:$/)),
});

export interface Config {
  nodeEnv: 'development' | 'test' | 'production';
  deployEnv: 'local' | 'ci' | 'dev' | 'staging' | 'production';
  port: number;
  logLevel: string;
  appOrigin: string;
  usercontentOrigin: string;
  databaseUrl: string;
  redisUrl: string;
  egressUrl: string;
  egressSecret: Buffer;
  egressSecretPrevious: Buffer | undefined;
  authCookieSecret: Buffer;
  kms:
    | { provider: 'local'; kekHex: string }
    | {
        provider: 'infisical';
        url: string;
        clientId: string;
        clientSecret: string;
        keyId: string;
      };
  github: { clientId: string; clientSecret: string } | undefined;
  email:
    | { transport: 'smtp'; smtpUrl: string; from: string }
    | { transport: 'resend'; apiKey: string; from: string };
  signupMode: 'invite' | 'open';
  /**
   * SEC-36: who may open the operator desk (lower-case address → the secret their one-time codes
   * are made from). Empty: nobody, and every desk route answers 404.
   */
  operators: ReadonlyMap<string, Buffer>;
  trustedProxyHops: number;
  limits: Limits;
  billing: BillingConfig | undefined;
}

/** The least a one-time-code secret may be: 160 bits (RFC 4226 §4). */
const OPERATOR_SECRET_BYTES = 20;

/** `a@example.com:BASE32,b@example.com:BASE32` → the map; undefined if any pair is not that. */
export function parseOperators(text: string | undefined): Map<string, Buffer> | undefined {
  const operators = new Map<string, Buffer>();
  if (text === undefined) return operators;
  for (const pair of text.split(',')) {
    const at = pair.lastIndexOf(':');
    const email = z.email().safeParse(pair.slice(0, Math.max(at, 0)).trim().toLowerCase());
    const secret = base32Decode(pair.slice(at + 1));
    if (at < 1 || !email.success || secret === undefined) return undefined;
    if (secret.length < OPERATOR_SECRET_BYTES || operators.has(email.data)) return undefined;
    operators.set(email.data, secret);
  }
  return operators;
}

export interface BillingConfig {
  environment: 'sandbox' | 'production';
  apiKey: string;
  webhookSecret: string;
  /** Paddle price ids: Pro (PADDLE_PRICE_MONTHLY/YEARLY), Max (PADDLE_PRICE_MAX_*), Ultra (PADDLE_PRICE_ULTRA_*). */
  prices: Record<BillingPlan, Record<BillingPeriod, string>>;
  checkoutUrl: string;
}

const PADDLE_VARIABLES = [
  'PADDLE_ENV',
  'PADDLE_API_KEY',
  'PADDLE_WEBHOOK_SECRET',
  'PADDLE_PRICE_MONTHLY',
  'PADDLE_PRICE_YEARLY',
  'PADDLE_PRICE_MAX_MONTHLY',
  'PADDLE_PRICE_MAX_YEARLY',
  'PADDLE_PRICE_ULTRA_MONTHLY',
  'PADDLE_PRICE_ULTRA_YEARLY',
] as const;

export function loadConfig(env: Env): Config {
  const parsed = EnvSchema.safeParse(env);
  const problems: string[] = [];
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const name = String(issue.path[0]);
      // Never echo the value: only whether it was missing or malformed.
      problems.push(env[name] === undefined ? `${name} is required` : `${name} is invalid`);
    }
  }
  let limits: Limits | undefined;
  try {
    limits = loadLimits(env);
  } catch (e) {
    if (!(e instanceof LimitConfigError)) throw e;
    problems.push(`${e.variable} must be a positive integer`);
  }
  if (!parsed.success || limits === undefined) throw new ConfigError(dedupe(problems));

  const e = parsed.data;
  const production = e.NODE_ENV === 'production';
  const deployEnv = e.DEPLOY_ENV ?? (production ? undefined : 'local');
  if (deployEnv === undefined) problems.push('DEPLOY_ENV is required when NODE_ENV=production');

  // SEC-10 / TC-CFG-002: the local key provider never runs in production.
  if (production && e.KMS_PROVIDER === 'local')
    problems.push('KMS_PROVIDER=local is not allowed when NODE_ENV=production (SEC-10)');
  if (production && e.LOCAL_KEK !== undefined)
    problems.push('LOCAL_KEK must not be set when NODE_ENV=production (SEC-10)');
  // LR-78: the cookie is __Host-dp_session, which browsers refuse with a Domain attribute.
  if (e.SESSION_COOKIE_DOMAIN !== undefined)
    problems.push(
      'SESSION_COOKIE_DOMAIN must not be set: the session cookie is host-only (SEC-12)',
    );
  // SEC-10 / OQ-48 / TC-CFG-004: the SMTP transport (Mailpit) never runs in production.
  if (e.SMTP_URL !== undefined && (deployEnv === 'production' || deployEnv === undefined))
    problems.push('SMTP_URL is not allowed when DEPLOY_ENV=production (SEC-10)');
  if (deployEnv === 'production' && !production)
    problems.push('DEPLOY_ENV=production requires NODE_ENV=production');
  // SEC-12: the session cookie is Secure, so production origins are https.
  if (production && !e.APP_ORIGIN.startsWith('https://'))
    problems.push('APP_ORIGIN must be https when NODE_ENV=production');
  // LR-49: the api sends keys to egress in the request body; in production that is over TLS.
  if (deployEnv === 'production' && !e.EGRESS_URL.startsWith('https://'))
    problems.push('EGRESS_URL must be https when DEPLOY_ENV=production');

  // SEC-36: a list that can't be read opens nothing by mistake: the api does not start.
  const operators = parseOperators(e.OPERATORS);
  if (operators === undefined) problems.push('OPERATORS is invalid');

  const kms = kmsConfig(e, problems);
  const billing = billingConfig(e, problems);
  if ((e.GITHUB_CLIENT_ID === undefined) !== (e.GITHUB_CLIENT_SECRET === undefined))
    problems.push('GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must be set together');
  if (e.SMTP_URL === undefined && e.RESEND_API_KEY === undefined)
    problems.push('RESEND_API_KEY is required (or SMTP_URL outside production)');

  if (
    problems.length > 0 ||
    kms === undefined ||
    deployEnv === undefined ||
    operators === undefined
  )
    throw new ConfigError(dedupe(problems));

  return {
    nodeEnv: e.NODE_ENV,
    deployEnv,
    port: e.PORT ?? 4000,
    logLevel: e.LOG_LEVEL ?? 'info',
    appOrigin: e.APP_ORIGIN,
    usercontentOrigin: e.USERCONTENT_ORIGIN,
    databaseUrl: e.DATABASE_URL,
    redisUrl: e.REDIS_URL,
    egressUrl: e.EGRESS_URL.replace(/\/+$/, ''),
    egressSecret: Buffer.from(e.EGRESS_SHARED_SECRET, 'hex'),
    egressSecretPrevious:
      e.EGRESS_SHARED_SECRET_PREVIOUS === undefined
        ? undefined
        : Buffer.from(e.EGRESS_SHARED_SECRET_PREVIOUS, 'hex'),
    authCookieSecret: Buffer.from(e.AUTH_COOKIE_SECRET, 'hex'),
    kms,
    github:
      e.GITHUB_CLIENT_ID !== undefined && e.GITHUB_CLIENT_SECRET !== undefined
        ? { clientId: e.GITHUB_CLIENT_ID, clientSecret: e.GITHUB_CLIENT_SECRET }
        : undefined,
    email:
      e.SMTP_URL !== undefined
        ? { transport: 'smtp', smtpUrl: e.SMTP_URL, from: e.EMAIL_FROM }
        : { transport: 'resend', apiKey: e.RESEND_API_KEY ?? '', from: e.EMAIL_FROM },
    signupMode: e.SIGNUP_MODE ?? 'invite',
    operators,
    trustedProxyHops: e.TRUSTED_PROXY_HOPS ?? 0,
    limits,
    billing,
  };
}

function kmsConfig(e: z.infer<typeof EnvSchema>, problems: string[]): Config['kms'] | undefined {
  if (e.KMS_PROVIDER === 'local') {
    if (e.LOCAL_KEK === undefined) {
      problems.push('LOCAL_KEK is required when KMS_PROVIDER=local');
      return undefined;
    }
    return { provider: 'local', kekHex: e.LOCAL_KEK };
  }
  const missing = (
    [
      'INFISICAL_URL',
      'INFISICAL_CLIENT_ID',
      'INFISICAL_CLIENT_SECRET',
      'INFISICAL_KMS_KEY_ID',
    ] as const
  ).filter((k) => e[k] === undefined);
  for (const k of missing) problems.push(`${k} is required when KMS_PROVIDER=infisical`);
  if (
    e.INFISICAL_URL === undefined ||
    e.INFISICAL_CLIENT_ID === undefined ||
    e.INFISICAL_CLIENT_SECRET === undefined ||
    e.INFISICAL_KMS_KEY_ID === undefined
  )
    return undefined;
  return {
    provider: 'infisical',
    url: e.INFISICAL_URL,
    clientId: e.INFISICAL_CLIENT_ID,
    clientSecret: e.INFISICAL_CLIENT_SECRET,
    keyId: e.INFISICAL_KMS_KEY_ID,
  };
}

type PaddleEnv = Pick<
  z.infer<typeof EnvSchema>,
  (typeof PADDLE_VARIABLES)[number] | 'PADDLE_CHECKOUT_URL'
>;

function billingConfig(e: PaddleEnv, problems: string[]): BillingConfig | undefined {
  const missing = PADDLE_VARIABLES.filter((k) => e[k] === undefined);
  if (missing.length === PADDLE_VARIABLES.length) {
    if (e.PADDLE_CHECKOUT_URL !== undefined)
      problems.push('PADDLE_CHECKOUT_URL needs the other PADDLE_* variables');
    return undefined;
  }
  if (missing.length > 0) {
    problems.push(`PADDLE_* variables must be set together; missing: ${missing.join(', ')}`);
    return undefined;
  }
  if (
    e.PADDLE_ENV === undefined ||
    e.PADDLE_API_KEY === undefined ||
    e.PADDLE_WEBHOOK_SECRET === undefined ||
    e.PADDLE_PRICE_MONTHLY === undefined ||
    e.PADDLE_PRICE_YEARLY === undefined ||
    e.PADDLE_PRICE_MAX_MONTHLY === undefined ||
    e.PADDLE_PRICE_MAX_YEARLY === undefined ||
    e.PADDLE_PRICE_ULTRA_MONTHLY === undefined ||
    e.PADDLE_PRICE_ULTRA_YEARLY === undefined
  )
    return undefined;
  const prices = {
    pro: { month: e.PADDLE_PRICE_MONTHLY, year: e.PADDLE_PRICE_YEARLY },
    max: { month: e.PADDLE_PRICE_MAX_MONTHLY, year: e.PADDLE_PRICE_MAX_YEARLY },
    ultra: { month: e.PADDLE_PRICE_ULTRA_MONTHLY, year: e.PADDLE_PRICE_ULTRA_YEARLY },
  };
  const all = Object.values(prices).flatMap((p) => [p.month, p.year]);
  if (new Set(all).size !== all.length)
    problems.push('the six PADDLE_PRICE_* variables (Pro, Max and Ultra) must all differ');
  return {
    environment: e.PADDLE_ENV,
    apiKey: e.PADDLE_API_KEY,
    webhookSecret: e.PADDLE_WEBHOOK_SECRET,
    prices,
    checkoutUrl: e.PADDLE_CHECKOUT_URL ?? `https://dotpane.com${BILLING.checkoutPath}`,
  };
}

/** The referrals job's hard timeout, and the most it may be (TDD §18). */
export const JOB_MAX_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * The referrals job (TDD §18, FR-16.8) runs from the api's image as a Railway cron, with only what
 * it needs: the database, and Paddle to move a next payment (all PADDLE_* or none, as for the
 * api). Without Paddle, free months for subscribers wait.
 */
export interface ReferralsJobConfig {
  databaseUrl: string;
  logLevel: string;
  timeoutMs: number;
  billing: BillingConfig | undefined;
}

const ReferralsEnvSchema = EnvSchema.pick({
  NODE_ENV: true,
  DATABASE_URL: true,
  LOG_LEVEL: true,
  PADDLE_ENV: true,
  PADDLE_API_KEY: true,
  PADDLE_WEBHOOK_SECRET: true,
  PADDLE_PRICE_MONTHLY: true,
  PADDLE_PRICE_YEARLY: true,
  PADDLE_PRICE_MAX_MONTHLY: true,
  PADDLE_PRICE_MAX_YEARLY: true,
  PADDLE_PRICE_ULTRA_MONTHLY: true,
  PADDLE_PRICE_ULTRA_YEARLY: true,
  PADDLE_CHECKOUT_URL: true,
}).extend({
  JOB_TIMEOUT_MS: optional(z.coerce.number().int().min(1000).max(JOB_MAX_TIMEOUT_MS)),
});

export function loadReferralsConfig(env: Env): ReferralsJobConfig {
  const parsed = ReferralsEnvSchema.safeParse(env);
  const problems: string[] = [];
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const name = String(issue.path[0]);
      problems.push(env[name] === undefined ? `${name} is required` : `${name} is invalid`);
    }
    throw new ConfigError(dedupe(problems));
  }
  const e = parsed.data;
  const billing = billingConfig(e, problems);
  if (problems.length > 0) throw new ConfigError(dedupe(problems));
  return {
    databaseUrl: e.DATABASE_URL,
    logLevel: e.LOG_LEVEL ?? 'info',
    timeoutMs: e.JOB_TIMEOUT_MS ?? JOB_MAX_TIMEOUT_MS,
    billing,
  };
}

function dedupe(items: readonly string[]): string[] {
  return [...new Set(items)];
}
