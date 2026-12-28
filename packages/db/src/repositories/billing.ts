// Billing rows (OQ-83): a user's Paddle customer id and the latest state of their subscription,
// as Paddle's webhooks report it. Reads are scoped by the session user (SEC-11); webhook writes
// are keyed by the Paddle customer id, which only the api ever links to a user.
import { and, eq, isNull, lte, ne, or, sql } from 'drizzle-orm';

import type { Db } from '../client.ts';
import { billing, planGrants, type SUBSCRIPTION_STATUSES, users } from '../schema.ts';
import { grantActiveAt } from './referrals.ts';

export type Billing = typeof billing.$inferSelect;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/**
 * What decides a user's plan (FR-12.7), in one query: their subscription's status and price, and
 * a plan granted to their address that hasn't ended at `now` (FR-16.8). Undefined for an unknown
 * user.
 */
export async function planFacts(
  db: Db,
  userId: string,
  now: Date = new Date(),
): Promise<
  | {
      status: SubscriptionStatus | null;
      priceId: string | null;
      grant: 'pro' | 'max' | 'ultra' | null;
    }
  | undefined
> {
  const [row] = await db
    .select({ status: billing.status, priceId: billing.priceId, grant: planGrants.plan })
    .from(users)
    .leftJoin(billing, eq(billing.userId, users.id))
    .leftJoin(planGrants, and(eq(planGrants.email, users.email), grantActiveAt(now)))
    .where(eq(users.id, userId));
  return row;
}

export async function getBilling(db: Db, userId: string): Promise<Billing | undefined> {
  const [row] = await db.select().from(billing).where(eq(billing.userId, userId));
  return row;
}

/**
 * Links a Paddle customer to the user, once. Returns the stored customer id, which is the
 * existing one if a concurrent checkout got there first.
 */
export async function linkBillingCustomer(
  db: Db,
  userId: string,
  paddleCustomerId: string,
): Promise<string> {
  await db.insert(billing).values({ userId, paddleCustomerId }).onConflictDoNothing({
    target: billing.userId,
  });
  const row = await getBilling(db, userId);
  if (row === undefined) throw new Error('billing row missing after insert');
  return row.paddleCustomerId;
}

export interface SubscriptionUpdate {
  paddleCustomerId: string;
  subscriptionId: string;
  status: SubscriptionStatus;
  priceId: string | null;
  period: 'month' | 'year' | null;
  currentPeriodEndsAt: Date | null;
  cancelsAt: Date | null;
  /** The webhook event's `occurred_at`. */
  occurredAt: Date;
}

export type SubscriptionUpdateResult =
  'applied' | 'stale' | 'unknown_customer' | 'second_subscription';

/**
 * Applies a subscription event unless a newer one was already applied. A different subscription
 * than the stored one replaces it only when the stored one has ended (LR-18): a second live
 * subscription for the same customer (someone paying with the user's email, or an old unpaid
 * form paid late) is `second_subscription` and changes nothing, and neither does any event for
 * it afterwards, its cancellation included.
 */
export async function applySubscriptionUpdate(
  db: Db,
  u: SubscriptionUpdate,
): Promise<SubscriptionUpdateResult> {
  const updated = await db
    .update(billing)
    .set({
      subscriptionId: u.subscriptionId,
      status: u.status,
      priceId: u.priceId,
      period: u.period,
      currentPeriodEndsAt: u.currentPeriodEndsAt,
      cancelsAt: u.cancelsAt,
      eventAt: u.occurredAt,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(billing.paddleCustomerId, u.paddleCustomerId),
        or(isNull(billing.eventAt), lte(billing.eventAt, u.occurredAt)),
        or(
          isNull(billing.subscriptionId),
          eq(billing.subscriptionId, u.subscriptionId),
          u.status === 'canceled' ? undefined : eq(billing.status, 'canceled'),
        ),
      ),
    )
    .returning({ userId: billing.userId });
  if (updated.length > 0) return 'applied';
  const [known] = await db
    .select({ subscriptionId: billing.subscriptionId, status: billing.status })
    .from(billing)
    .where(eq(billing.paddleCustomerId, u.paddleCustomerId));
  if (known === undefined) return 'unknown_customer';
  return known.subscriptionId !== u.subscriptionId && known.status !== 'canceled'
    ? 'second_subscription'
    : 'stale';
}

/**
 * LR-17: moves the user's billing row to the Paddle customer that paid their checkout, when
 * Paddle made a new customer for it (the buyer changed the email in Paddle's form). Only while
 * the user has no live subscription; returns whether the row moved.
 */
export async function relinkBillingCustomer(
  db: Db,
  userId: string,
  paddleCustomerId: string,
): Promise<boolean> {
  const moved = await db
    .update(billing)
    .set({ paddleCustomerId, updatedAt: sql`now()` })
    .where(
      and(
        eq(billing.userId, userId),
        or(isNull(billing.subscriptionId), eq(billing.status, 'canceled')),
      ),
    )
    .returning({ userId: billing.userId });
  return moved.length > 0;
}

/** Whether a Paddle subscription is already stored for some user (it is Dotpane's). */
export async function hasSubscription(db: Db, subscriptionId: string): Promise<boolean> {
  const [row] = await db
    .select({ userId: billing.userId })
    .from(billing)
    .where(eq(billing.subscriptionId, subscriptionId))
    .limit(1);
  return row !== undefined;
}

/** The user's subscription that still needs cancelling at Paddle, if any. */
export async function liveSubscriptionId(db: Db, userId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ id: billing.subscriptionId })
    .from(billing)
    .where(and(eq(billing.userId, userId), ne(billing.status, 'canceled')));
  return row?.id ?? undefined;
}
