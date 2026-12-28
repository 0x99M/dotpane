// A Paddle subscription entity and what Dotpane stores of it (OQ-83). Shared by the webhook
// (billing.service.ts) and `billing sync` (LR-36), which runs on Node directly, so this module
// has no decorators in its import graph.
import type { SubscriptionUpdate } from '@dotpane/db';
import { BILLING, type BillingPlan } from '@dotpane/shared';
import * as z from 'zod';

import type { BillingConfig } from '../config/env.ts';

export const Timestamp = z.iso.datetime({ offset: true });

export const SubscriptionSchema = z.object({
  id: z.string().regex(/^sub_[a-z0-9]+$/),
  status: z.enum(BILLING.statuses),
  customer_id: z.string().regex(/^ctm_[a-z0-9]+$/),
  items: z.array(z.object({ price: z.object({ id: z.string().max(100) }).nullish() })),
  billing_cycle: z.object({ interval: z.string(), frequency: z.number() }).nullish(),
  current_billing_period: z.object({ ends_at: Timestamp }).nullish(),
  scheduled_change: z.object({ action: z.string(), effective_at: Timestamp }).nullish(),
});

export type Subscription = z.infer<typeof SubscriptionSchema>;

/** What a Paddle subscription entity stores, as of `occurredAt` (the webhook and `billing sync`). */
export function subscriptionUpdate(
  s: Subscription,
  occurredAt: Date,
  billing: BillingConfig,
): SubscriptionUpdate {
  const priceId = s.items[0]?.price?.id ?? null;
  return {
    paddleCustomerId: s.customer_id,
    subscriptionId: s.id,
    status: s.status,
    priceId,
    period: periodOf(s, priceId, billing),
    currentPeriodEndsAt: date(s.current_billing_period?.ends_at),
    cancelsAt:
      s.scheduled_change?.action === 'cancel' ? date(s.scheduled_change.effective_at) : null,
    occurredAt,
  };
}

/** The plan a stored price belongs to, or null for a price this configuration doesn't name. */
export function planOfPrice(
  priceId: string | null,
  billing: BillingConfig | undefined,
): BillingPlan | null {
  if (priceId === null || billing === undefined) return null;
  for (const plan of BILLING.plans)
    if (Object.values(billing.prices[plan]).includes(priceId)) return plan;
  return null;
}

function periodOf(
  s: Subscription,
  priceId: string | null,
  billing: BillingConfig,
): 'month' | 'year' | null {
  for (const plan of BILLING.plans)
    for (const period of BILLING.periods)
      if (priceId === billing.prices[plan][period]) return period;
  const cycle = s.billing_cycle;
  if (cycle?.frequency === 1 && (cycle.interval === 'month' || cycle.interval === 'year'))
    return cycle.interval;
  return null;
}

const date = (iso: string | undefined | null) => (iso == null ? null : new Date(iso));
