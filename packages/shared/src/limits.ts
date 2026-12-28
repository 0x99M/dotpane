// PRD §5: every limit is env-configurable (TDD §14 `LIMIT_*`). Defaults below. They are the Pro
// plan's; Free and Max scale them (FREE_LIMITS, MAX_FACTORS, FR-12.7).

export const LIMIT_DEFINITIONS = {
  canvasesPerUser: { env: 'LIMIT_CANVASES', default: 20 },
  instancesPerCanvas: { env: 'LIMIT_INSTANCES_PER_CANVAS', default: 40 },
  panesPerUser: { env: 'LIMIT_PANES', default: 100 },
  codeBytesPerVersion: { env: 'LIMIT_CODE_BYTES', default: 256 * 1024 },
  manifestBytes: { env: 'LIMIT_MANIFEST_BYTES', default: 16 * 1024 },
  secretsPerUser: { env: 'LIMIT_SECRETS', default: 50 },
  secretValueBytes: { env: 'LIMIT_SECRET_VALUE_BYTES', default: 8 * 1024 },
  hostsPerSecret: { env: 'LIMIT_HOSTS_PER_SECRET', default: 10 },
  storageBytesPerInstance: { env: 'LIMIT_STORAGE_TOTAL_BYTES', default: 256 * 1024 },
  storageValueBytes: { env: 'LIMIT_STORAGE_VALUE_BYTES', default: 64 * 1024 },
  storageKeysPerInstance: { env: 'LIMIT_STORAGE_KEYS', default: 100 },
  storageWritesPerMinute: { env: 'LIMIT_STORAGE_WRITES_PER_MINUTE', default: 60 },
  proxyPerMinute: { env: 'LIMIT_PROXY_PER_MINUTE', default: 60 },
  proxyInflight: { env: 'LIMIT_PROXY_INFLIGHT', default: 10 },
  proxyMonthly: { env: 'LIMIT_PROXY_MONTHLY', default: 100_000 },
  proxyTimeoutMs: { env: 'LIMIT_PROXY_TIMEOUT_MS', default: 10_000 },
  proxyMaxResponseBytes: { env: 'LIMIT_PROXY_MAX_RESPONSE_BYTES', default: 2 * 1024 * 1024 },
  proxyMaxRequestBytes: { env: 'LIMIT_PROXY_MAX_REQUEST_BYTES', default: 256 * 1024 },
  magicLinksPerHour: { env: 'LIMIT_MAGIC_LINKS_PER_HOUR', default: 5 },
  // LR-77: sign-in emails a day, in total, to addresses that have no account yet.
  signUpEmailsPerDay: { env: 'LIMIT_SIGNUP_EMAILS_PER_DAY', default: 500 },
  // LR-52: versions an account may save in an hour (each is a full copy of the code).
  versionsPerHour: { env: 'LIMIT_VERSIONS_PER_HOUR', default: 60 },
  minRefreshSeconds: { env: 'MIN_REFRESH_SECONDS', default: 15 },
  // Shared by every user (SEC-19, SEC-28): calls to one API host through the proxy, store key
  // checks per store, and every api request per user and per IP.
  proxyPerHostPerMinute: { env: 'LIMIT_PROXY_PER_HOST_PER_MINUTE', default: 600 },
  storeChecksPerMinute: { env: 'LIMIT_STORE_CHECKS_PER_MINUTE', default: 50 },
  apiPerMinute: { env: 'LIMIT_API_PER_MINUTE', default: 300 },
  apiPerMinutePerIp: { env: 'LIMIT_API_PER_MINUTE_PER_IP', default: 1200 },
  // MCP (FR-14, SEC-19, SEC-21)
  mcpTokensPerUser: { env: 'LIMIT_MCP_TOKENS', default: 10 },
  mcpCallsPerMinute: { env: 'LIMIT_MCP_CALLS_PER_MINUTE', default: 60 },
  mcpCallsPerDay: { env: 'LIMIT_MCP_CALLS_PER_DAY', default: 2000 },
} as const;

export type LimitName = keyof typeof LIMIT_DEFINITIONS;
export type Limits = Readonly<Record<LimitName, number>>;

export const DEFAULT_LIMITS: Limits = Object.fromEntries(
  Object.entries(LIMIT_DEFINITIONS).map(([name, def]) => [name, def.default]),
) as Limits;

export class LimitConfigError extends Error {
  readonly variable: string;
  constructor(variable: string) {
    // The value is deliberately not echoed (config errors must never print values).
    super(`${variable} must be a positive integer`);
    this.name = 'LimitConfigError';
    this.variable = variable;
  }
}

/** Reads `LIMIT_*` overrides. Unset or empty → default; anything but a positive integer → throws. */
export function loadLimits(env: Readonly<Record<string, string | undefined>>): Limits {
  const out: Record<string, number> = {};
  for (const [name, def] of Object.entries(LIMIT_DEFINITIONS)) {
    const raw = env[def.env];
    if (raw === undefined || raw.trim() === '') {
      out[name] = def.default;
      continue;
    }
    if (!/^\d+$/.test(raw.trim()) || Number(raw) < 1 || !Number.isSafeInteger(Number(raw))) {
      throw new LimitConfigError(def.env);
    }
    out[name] = Number(raw);
  }
  return out as Limits;
}

/** The plans a user can be on (FR-12.7, FR-12.8): Free without a subscription, then Pro, Max and Ultra. */
export const PLANS = ['free', 'pro', 'max', 'ultra'] as const;
export type Plan = (typeof PLANS)[number];

/** Max's features (Gallery code, Max panes, pane files, AI agents) are Max's and Ultra's. */
export function hasMaxFeatures(plan: Plan): boolean {
  return plan === 'max' || plan === 'ultra';
}

/** The limits a plan sets apart from Pro's, which are the configured ones (owner, 2026-11-17). */
export type PlanLimitName =
  | 'canvasesPerUser'
  | 'instancesPerCanvas'
  | 'panesPerUser'
  | 'secretsPerUser'
  | 'proxyPerMinute'
  | 'proxyInflight'
  | 'proxyMonthly'
  | 'minRefreshSeconds';

/**
 * Free is small: one canvas, six panes (the Gallery's or its own, OQ-136), a 5-minute refresh.
 * These are ceilings; a smaller configured limit still bounds Free (Free never gets more than
 * Pro). `proxyMonthly` is, on Free, the month's calls made without a key that had to go through
 * Dotpane: calls made with a key are counted once and for all instead (FREE_ONCE).
 */
export const FREE_LIMITS: Readonly<Record<PlanLimitName, number>> = {
  canvasesPerUser: 1,
  instancesPerCanvas: 6,
  panesPerUser: 6,
  secretsPerUser: 2,
  proxyPerMinute: 10,
  proxyInflight: 3,
  proxyMonthly: 3_000,
  minRefreshSeconds: 300,
};

/**
 * What Free gets once, not every month (owner, 2026-11-27, OQ-136): calls made with a key.
 * When they are used up, panes that need no key keep running and the others say why they stopped.
 */
export const FREE_ONCE = { callsWithKeys: 10_000 } as const;

/**
 * Max is Pro's configured limits times these (owner, 2026-11-17), so Max stays configurable with
 * them (PRD §5) and is always larger than Pro. With the defaults: 50 canvases, 300 panes, 100
 * secrets, 120 calls a minute, 300,000 a month. A factor of 1 keeps Pro's limit.
 */
export const MAX_FACTORS: Readonly<Record<PlanLimitName, number>> = {
  canvasesPerUser: 2.5,
  instancesPerCanvas: 1,
  panesPerUser: 3,
  secretsPerUser: 2,
  proxyPerMinute: 2,
  proxyInflight: 2,
  proxyMonthly: 3,
  minRefreshSeconds: 1,
};

/**
 * Ultra is about twice Max (owner, 2026-11-17, FR-12.8): 100 canvases, 600 panes, 200 secrets,
 * 240 calls a minute, 600,000 a month and a 5-second minimum refresh with the defaults. A refresh
 * factor below 1 is the shorter interval (never under 1 second).
 */
export const ULTRA_FACTORS: Readonly<Record<PlanLimitName, number>> = {
  canvasesPerUser: 5,
  instancesPerCanvas: 1,
  panesPerUser: 6,
  secretsPerUser: 4,
  proxyPerMinute: 4,
  proxyInflight: 4,
  proxyMonthly: 6,
  minRefreshSeconds: 1 / 3,
};

/** The limits for `plan`, from the configured (Pro) ones (FR-12.7). */
export function limitsForPlan(plan: Plan, configured: Limits): Limits {
  if (plan === 'pro') return configured;
  const out: Record<string, number> = { ...configured };
  for (const name of Object.keys(FREE_LIMITS) as PlanLimitName[]) {
    if (plan === 'ultra')
      out[name] = Math.max(1, Math.floor(configured[name] * ULTRA_FACTORS[name]));
    else if (plan === 'max') out[name] = Math.floor(configured[name] * MAX_FACTORS[name]);
    else
      out[name] =
        name === 'minRefreshSeconds'
          ? // A larger minimum refresh is the smaller allowance.
            Math.max(configured[name], FREE_LIMITS[name])
          : Math.min(configured[name], FREE_LIMITS[name]);
  }
  return out as Limits;
}

/** The order of the plans, to take the better of a subscription and a grant. */
export function betterPlan(a: Plan, b: Plan): Plan {
  return PLANS.indexOf(a) >= PLANS.indexOf(b) ? a : b;
}
