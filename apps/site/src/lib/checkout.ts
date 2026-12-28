// What the /checkout page's script decides, as pure functions so they are unit-tested
// (checkout.test.ts). Runs in the browser: nothing here may read process.env.

/** A transaction id the app put in `?txn=`, or undefined for anything else. */
export function transactionFrom(search: string): string | undefined {
  const txn = new URLSearchParams(search).get('txn');
  return txn !== null && /^txn_[a-z0-9]{10,64}$/.test(txn) ? txn : undefined;
}

/** Paddle opens links it made itself (`?_ptxn=`); the page must not open those again. */
export function paddleOpensItself(search: string): boolean {
  return new URLSearchParams(search).has('_ptxn');
}

export type Period = 'monthly' | 'yearly';
export type Plan = 'pro' | 'max' | 'ultra';
export type Prices = Record<Plan, { monthly: string; yearly: string }>;

/** The plan the app named in `?plan=` (Pro unless it says max or ultra), shown until Paddle loads. */
export function planFrom(search: string): Plan {
  const plan = new URLSearchParams(search).get('plan');
  return plan === 'max' || plan === 'ultra' ? plan : 'pro';
}

/** Which plan and period a checkout's first price is, or undefined for a price that is neither. */
export function priceOf(
  priceId: string | undefined,
  prices: Prices,
): { plan: Plan; period: Period } | undefined {
  for (const plan of ['pro', 'max', 'ultra'] as const)
    for (const period of ['monthly', 'yearly'] as const)
      if (priceId !== undefined && priceId === prices[plan][period]) return { plan, period };
  return undefined;
}

/** SITE.md §3 (OQ-87; Ultra, PRD FR-12.8). */
const AMOUNTS: Record<Plan, { monthly: string; yearly: string; perMonth: string }> = {
  pro: { monthly: '$9', yearly: '$90', perMonth: '$7.50' },
  max: { monthly: '$19', yearly: '$190', perMonth: '$15.83' },
  ultra: { monthly: '$39', yearly: '$390', perMonth: '$32.50' },
};

export const PLAN_TITLES: Record<Plan, string> = {
  pro: 'Dotpane Pro',
  max: 'Dotpane Max',
  ultra: 'Dotpane Ultra',
};

/** What the order card shows for a plan and period (docs/design/site/SiteCheckout.dc.html). */
export function periodText(
  period: Period,
  plan: Plan = 'pro',
): {
  price: string;
  per: string;
  note: string;
  renews: string;
} {
  const a = AMOUNTS[plan];
  return period === 'yearly'
    ? {
        price: a.yearly,
        per: 'a year',
        note: `That is ${a.perMonth} a month. Tax is added in the next step where it applies.`,
        renews: 'Renews every year until you cancel.',
      }
    : {
        price: a.monthly,
        per: 'a month',
        note: 'Tax is added in the next step where it applies.',
        renews: 'Renews every month until you cancel.',
      };
}
