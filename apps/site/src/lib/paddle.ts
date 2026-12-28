// Paddle on /checkout (docs/SITE.md §5). Eight build variables, none a secret: a client-side
// token may only open checkouts and preview prices (Paddle's own description). All eight unset
// means payments are not switched on and no page loads Paddle; a partial or malformed set
// fails the build with the variable names only.
// The checkout page's own script helpers are in checkout.ts (this file reads process.env).

export type PaddleEnv = 'sandbox' | 'production';

export type PlanPrices = Record<'pro' | 'max' | 'ultra', { monthly: string; yearly: string }>;

export interface PaddleConfig {
  env: PaddleEnv;
  token: string;
  /** Pro's prices (PADDLE_PRICE_MONTHLY/YEARLY), Max's (PADDLE_PRICE_MAX_*, OQ-87) and Ultra's (PADDLE_PRICE_ULTRA_*). */
  prices: PlanPrices;
}

/** Paddle.js v2, the only third-party script on the site (SITE-07). */
export const PADDLE_SCRIPT = 'https://cdn.paddle.com/paddle/v2/paddle.js';

export const PADDLE_VARIABLES = [
  'PADDLE_ENV',
  'PADDLE_CLIENT_TOKEN',
  'PADDLE_PRICE_MONTHLY',
  'PADDLE_PRICE_YEARLY',
  'PADDLE_PRICE_MAX_MONTHLY',
  'PADDLE_PRICE_MAX_YEARLY',
  'PADDLE_PRICE_ULTRA_MONTHLY',
  'PADDLE_PRICE_ULTRA_YEARLY',
] as const;

const TOKEN = /^(test|live)_[A-Za-z0-9]+$/;
const PRICE = /^pri_[a-z0-9]+$/;

type Env = Readonly<Record<string, string | undefined>>;

/** The checkout's Paddle settings, or undefined when payments are not switched on. */
export function parsePaddle(env: Env): PaddleConfig | undefined {
  const value = (name: (typeof PADDLE_VARIABLES)[number]) => {
    const v = env[name]?.trim();
    return v === undefined || v === '' ? undefined : v;
  };
  const set = PADDLE_VARIABLES.filter((n) => value(n) !== undefined);
  if (set.length === 0) return undefined;
  if (set.length < PADDLE_VARIABLES.length) {
    const missing = PADDLE_VARIABLES.filter((n) => value(n) === undefined);
    throw new Error(`Set all eight Paddle variables or none; missing: ${missing.join(', ')}`);
  }
  const env_ = value('PADDLE_ENV') ?? '';
  const token = value('PADDLE_CLIENT_TOKEN') ?? '';
  const prices: PlanPrices = {
    pro: {
      monthly: value('PADDLE_PRICE_MONTHLY') ?? '',
      yearly: value('PADDLE_PRICE_YEARLY') ?? '',
    },
    max: {
      monthly: value('PADDLE_PRICE_MAX_MONTHLY') ?? '',
      yearly: value('PADDLE_PRICE_MAX_YEARLY') ?? '',
    },
    ultra: {
      monthly: value('PADDLE_PRICE_ULTRA_MONTHLY') ?? '',
      yearly: value('PADDLE_PRICE_ULTRA_YEARLY') ?? '',
    },
  };
  const problems: string[] = [];
  if (env_ !== 'sandbox' && env_ !== 'production')
    problems.push('PADDLE_ENV must be "sandbox" or "production"');
  const kind = TOKEN.exec(token)?.[1];
  if (kind === undefined) problems.push('PADDLE_CLIENT_TOKEN is not a Paddle client-side token');
  else if ((kind === 'test') !== (env_ === 'sandbox'))
    problems.push(
      'PADDLE_CLIENT_TOKEN does not match PADDLE_ENV (test_ is sandbox, live_ is production)',
    );
  const named = [
    ['PADDLE_PRICE_MONTHLY', prices.pro.monthly],
    ['PADDLE_PRICE_YEARLY', prices.pro.yearly],
    ['PADDLE_PRICE_MAX_MONTHLY', prices.max.monthly],
    ['PADDLE_PRICE_MAX_YEARLY', prices.max.yearly],
    ['PADDLE_PRICE_ULTRA_MONTHLY', prices.ultra.monthly],
    ['PADDLE_PRICE_ULTRA_YEARLY', prices.ultra.yearly],
  ] as const;
  for (const [name, id] of named)
    if (!PRICE.test(id)) problems.push(`${name} is not a Paddle price id`);
  const ids = named.map(([, id]) => id).filter((id) => PRICE.test(id));
  if (new Set(ids).size !== ids.length)
    problems.push('Two of the PADDLE_PRICE_* variables are the same price');
  if (problems.length > 0) throw new Error(problems.join('; '));
  return { env: env_ as PaddleEnv, token, prices };
}

/** Read once at build time. */
export const PADDLE: PaddleConfig | undefined = parsePaddle(process.env);
