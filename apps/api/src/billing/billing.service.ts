// Payments through Paddle (OQ-83). The api creates the checkout transaction itself, with the
// signed-in user's Paddle customer, so a payment can only ever be credited to the account that
// started it. Paddle's webhooks then report the subscription; they are trusted only with a valid
// signature (SEC-13's webhook exception) and are applied in `occurred_at` order.
import {
  applySubscriptionUpdate,
  type Billing,
  type Db,
  getBilling,
  hasSubscription,
  linkBillingCustomer,
  liveSubscriptionId,
  planFacts,
  relinkBillingCustomer,
  type User,
} from '@dotpane/db';
import {
  betterPlan,
  BILLING,
  type BillingPeriod,
  type BillingPlan,
  type BillingResponse,
  type Limits,
  limitsForPlan,
  type Plan,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import * as z from 'zod';

import type { Clock } from '../clock.ts';
import type { BillingConfig, Config } from '../config/env.ts';
import { AppError } from '../http/problem.ts';
import { enforce, type RateLimiter } from '../ratelimit/rate-limiter.ts';
import { CLOCK, CONFIG, DB, LOGGER, PADDLE, RATE_LIMITER } from '../tokens.ts';
import { type PaddleApi, PaddleError } from './paddle-client.ts';
import {
  planOfPrice,
  type Subscription,
  SubscriptionSchema,
  subscriptionUpdate,
  Timestamp,
} from './subscription.ts';
import { verifyPaddleSignature } from './signature.ts';

const HOUR_MS = 60 * 60 * 1000;

/** The webhook envelope. Unknown fields are ignored; Paddle adds them over time. */
const EventSchema = z.object({
  event_id: z.string().min(1).max(100),
  event_type: z.string().min(1).max(100),
  occurred_at: Timestamp,
  data: z.unknown(),
});

/** A Paddle adjustment (refund, credit, chargeback), trimmed to what LR-19 reads. */
const AdjustmentSchema = z.object({
  id: z.string().regex(/^adj_[a-z0-9]+$/),
  action: z.string().max(40),
  type: z.string().max(20).nullish(),
  status: z.string().max(40),
  subscription_id: z
    .string()
    .regex(/^sub_[a-z0-9]+$/)
    .nullish(),
  items: z
    .array(z.object({ type: z.string().max(20) }))
    .max(50)
    .nullish(),
});
type Adjustment = z.infer<typeof AdjustmentSchema>;

/**
 * Whether an adjustment takes back the whole payment: any chargeback, or a refund that is
 * `full`, or lists only whole items (a Dotpane transaction has one item; Paddle adds `tax`).
 */
function takesItAllBack(a: Adjustment): boolean {
  if (a.status !== 'approved') return false;
  if (a.action === 'chargeback') return true;
  if (a.action !== 'refund') return false;
  if (a.type === 'full') return true;
  const items = a.items ?? [];
  return (
    items.some((i) => i.type === 'full') &&
    items.every((i) => i.type === 'full' || i.type === 'tax')
  );
}

export type WebhookOutcome =
  'applied' | 'stale' | 'unknown_customer' | 'second_subscription' | 'cancelled' | 'ignored';

const planName = (plan: BillingPlan) => ({ pro: 'Pro', max: 'Max', ultra: 'Ultra' })[plan];

const unavailable = () =>
  new AppError(503, 'BILLING_UNAVAILABLE', 'Payments aren’t available right now.');

@Injectable()
export class BillingService {
  readonly #db: Db;
  readonly #config: Config;
  readonly #clock: Clock;
  readonly #logger: Logger;
  readonly #limiter: RateLimiter;
  readonly #paddle: PaddleApi | undefined;

  constructor(
    @Inject(DB) db: Db,
    @Inject(CONFIG) config: Config,
    @Inject(CLOCK) clock: Clock,
    @Inject(LOGGER) logger: Logger,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
    @Inject(PADDLE) paddle: PaddleApi | null,
  ) {
    this.#db = db;
    this.#config = config;
    this.#clock = clock;
    this.#logger = logger.child({ component: 'billing' });
    this.#limiter = limiter;
    this.#paddle = paddle ?? undefined;
  }

  async status(user: User): Promise<BillingResponse> {
    const row = await getBilling(this.#db, user.id);
    return toResponse(this.#config.billing, row);
  }

  /**
   * The plan the user is on now (FR-12.6, FR-12.7): the better of a live subscription's plan
   * (active, trialing, past_due) and a plan granted to their address that hasn't ended (FR-16.8);
   * otherwise Free.
   */
  async plan(user: User): Promise<Plan> {
    const facts = await planFacts(this.#db, user.id, this.#clock.now());
    if (facts === undefined) return 'free';
    const live =
      facts.status !== null && (BILLING.liveStatuses as readonly string[]).includes(facts.status);
    // A live subscription at a price this api doesn't know (e.g. an old one) counts as Pro.
    const subscribed: Plan = live
      ? (planOfPrice(facts.priceId, this.#config.billing) ?? 'pro')
      : 'free';
    return betterPlan(subscribed, facts.grant ?? 'free');
  }

  /** The user's plan and its limits (FR-12.7): what every limit check uses. */
  async limits(user: User): Promise<{ plan: Plan; limits: Limits }> {
    const plan = await this.plan(user);
    return { plan, limits: limitsForPlan(plan, this.#config.limits) };
  }

  /** Creates a Paddle transaction for the user and returns the site checkout page for it. */
  async checkout(user: User, plan: BillingPlan, period: BillingPeriod): Promise<{ url: string }> {
    const { billing, paddle } = this.#configured();
    const row = await getBilling(this.#db, user.id);
    if (row?.status !== undefined && row.status !== null && row.status !== 'canceled')
      throw new AppError(
        409,
        'ALREADY_SUBSCRIBED',
        'You already have a subscription. Change or cancel it with Manage billing.',
      );
    await this.#rateLimit(user.id);
    try {
      const customerId =
        row?.paddleCustomerId ??
        (await linkBillingCustomer(this.#db, user.id, await paddle.customerFor(user.email)));
      const txn = await paddle.createTransaction({
        customerId,
        priceId: billing.prices[plan][period],
        userId: user.id,
      });
      const url = new URL(billing.checkoutUrl);
      url.searchParams.set('txn', txn);
      // The page names the plan before Paddle loads, then checks it against the price.
      url.searchParams.set('plan', plan);
      return { url: url.toString() };
    } catch (e) {
      throw this.#paddleFailure(e, 'checkout');
    }
  }

  /**
   * FR-12.6: moves a live subscription to the other plan at the same period. Paddle charges the
   * prorated difference now (or credits it) and keeps the old price if that payment fails. The
   * updated subscription Paddle returns is applied at once, so Billing shows the new plan without
   * waiting for the webhook, which then arrives with the same state.
   */
  async changePlan(user: User, plan: BillingPlan): Promise<BillingResponse> {
    const { billing, paddle } = this.#configured();
    const row = await getBilling(this.#db, user.id);
    const current = toResponse(billing, row);
    const sub = current.subscription;
    if (row?.subscriptionId == null || sub === null || current.plan === 'none')
      throw new AppError(
        404,
        'NOT_FOUND',
        'You have no subscription to change. Subscribe instead.',
      );
    if (sub.plan === plan)
      throw new AppError(409, 'PLAN_CHANGE_UNAVAILABLE', `You are already on ${planName(plan)}.`);
    if (!(BILLING.changeableStatuses as readonly string[]).includes(sub.status))
      throw new AppError(
        409,
        'PLAN_CHANGE_UNAVAILABLE',
        'Your last payment didn’t go through. Update your payment method in Manage billing first.',
      );
    if (sub.cancelsAt !== null)
      throw new AppError(
        409,
        'PLAN_CHANGE_UNAVAILABLE',
        'Your subscription is set to end, so its plan can’t change. Choose a plan again after it ends.',
      );
    if (sub.period === null)
      throw new AppError(409, 'PLAN_CHANGE_UNAVAILABLE', 'Change this plan in Manage billing.');
    await this.#rateLimit(user.id);
    let updated: unknown;
    try {
      updated = await paddle.changePrice(row.subscriptionId, billing.prices[plan][sub.period]);
    } catch (e) {
      if (e instanceof PaddleError && e.status < 500 && e.code !== 'unknown') {
        // e.g. the prorated payment was declined: nothing changed at Paddle.
        this.#logger.warn(
          { action: 'change_plan', status: e.status, code: e.code },
          'paddle refused',
        );
        throw new AppError(
          409,
          'PLAN_CHANGE_UNAVAILABLE',
          'Paddle couldn’t change the plan, so nothing changed. Check your payment method in Manage billing.',
        );
      }
      throw this.#paddleFailure(e, 'change_plan');
    }
    const parsed = SubscriptionSchema.extend({ updated_at: Timestamp }).safeParse(updated);
    if (parsed.success) await this.#apply(parsed.data, new Date(parsed.data.updated_at), billing);
    else
      this.#logger.warn(
        { action: 'change_plan' },
        'unexpected subscription shape; awaiting webhook',
      );
    return this.status(user);
  }

  /** A link to Paddle's customer portal: payment method, invoices, plan changes, cancelling. */
  async portal(user: User): Promise<{ url: string }> {
    const { paddle } = this.#configured();
    const row = await getBilling(this.#db, user.id);
    if (row === undefined)
      throw new AppError(404, 'NOT_FOUND', 'There is no billing account for you yet.');
    await this.#rateLimit(user.id);
    try {
      const subs = row.subscriptionId === null ? [] : [row.subscriptionId];
      return { url: await paddle.portalUrl(row.paddleCustomerId, subs) };
    } catch (e) {
      throw this.#paddleFailure(e, 'portal');
    }
  }

  /**
   * Before an account is deleted (FR-01.5): a live subscription is cancelled at Paddle first, so
   * nobody keeps paying for an account that no longer exists. If that fails, deletion stops.
   */
  async cancelForDeletion(user: User): Promise<void> {
    const subscriptionId = await liveSubscriptionId(this.#db, user.id);
    if (subscriptionId === undefined) return;
    if (this.#paddle === undefined)
      throw new AppError(
        503,
        'BILLING_UNAVAILABLE',
        'Your subscription couldn’t be cancelled. Email support@dotpane.com to delete your account.',
      );
    try {
      await this.#paddle.cancelNow(subscriptionId);
    } catch (e) {
      this.#logger.error({ code: e instanceof PaddleError ? e.code : 'error' }, 'cancel failed');
      throw new AppError(
        503,
        'BILLING_UNAVAILABLE',
        'Your subscription couldn’t be cancelled, so your account was kept. Try again in a minute.',
      );
    }
  }

  /** Verifies and applies one webhook delivery. Throws 403 for a bad signature. */
  async webhook(
    rawBody: Buffer | undefined,
    signature: string | string[] | undefined,
  ): Promise<WebhookOutcome> {
    const billing = this.#config.billing;
    if (billing === undefined) throw unavailable();
    if (
      rawBody === undefined ||
      !verifyPaddleSignature(
        signature,
        rawBody,
        billing.webhookSecret,
        this.#clock.now(),
        BILLING.webhookToleranceSeconds,
      )
    )
      throw new AppError(403, 'FORBIDDEN', 'Invalid webhook signature.');

    let json: unknown;
    try {
      json = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new AppError(400, 'VALIDATION_FAILED', 'Body is not JSON.');
    }
    const event = EventSchema.safeParse(json);
    if (!event.success) throw new AppError(400, 'VALIDATION_FAILED', 'Not a Paddle event.');
    const { event_id: eventId, event_type: type } = event.data;
    if (type === 'adjustment.created' || type === 'adjustment.updated')
      return this.#adjustment(eventId, type, event.data.data);
    if (!type.startsWith('subscription.')) {
      this.#logger.info({ eventId, type, outcome: 'ignored' }, 'paddle webhook');
      return 'ignored';
    }
    const sub = SubscriptionSchema.safeParse(event.data.data);
    if (!sub.success) throw new AppError(400, 'VALIDATION_FAILED', 'Not a subscription.');
    const s = sub.data;
    // The Paddle account can sell other products to the same customers. A subscription is
    // Dotpane's if it is at one of Dotpane's prices or already stored; any other is ignored, so
    // it never grants a plan or replaces the customer's Dotpane subscription.
    if (
      planOfPrice(s.items[0]?.price?.id ?? null, billing) === null &&
      !(await hasSubscription(this.#db, s.id))
    ) {
      this.#logger.info(
        { eventId, type, subscriptionId: s.id, outcome: 'ignored', reason: 'other_product' },
        'paddle webhook',
      );
      return 'ignored';
    }
    const occurredAt = new Date(event.data.occurred_at);
    let outcome = await this.#apply(s, occurredAt, billing);
    if (outcome === 'unknown_customer') outcome = await this.#relink(s, occurredAt, billing);
    const fields = { eventId, type, subscriptionId: s.id, status: s.status, outcome };
    // Both mean someone paid and holds no plan for it: a person refunds it by hand (LR-17, LR-18).
    if (outcome === 'unknown_customer' || outcome === 'second_subscription')
      this.#logger.error(fields, 'paddle webhook: a paid subscription holds no plan');
    else this.#logger.info(fields, 'paddle webhook');
    return outcome;
  }

  /**
   * LR-19: a full refund or a chargeback ends the plan it paid for (the Refund Policy says so).
   * At Paddle either one leaves the subscription active, so the api cancels it now; Paddle's
   * `subscription.canceled` then ends the plan and the invitee stops counting. A refund counts
   * once approved; a partial one changes nothing, and so does one for another product.
   */
  async #adjustment(eventId: string, type: string, data: unknown): Promise<WebhookOutcome> {
    const parsed = AdjustmentSchema.safeParse(data);
    if (!parsed.success) throw new AppError(400, 'VALIDATION_FAILED', 'Not an adjustment.');
    const a = parsed.data;
    const ends =
      takesItAllBack(a) &&
      a.subscription_id != null &&
      (await hasSubscription(this.#db, a.subscription_id));
    const fields = { eventId, type, adjustmentId: a.id, action: a.action, status: a.status };
    if (!ends || a.subscription_id == null) {
      this.#logger.info({ ...fields, outcome: 'ignored' }, 'paddle webhook');
      return 'ignored';
    }
    try {
      await this.#configured().paddle.cancelNow(a.subscription_id);
    } catch (e) {
      throw this.#paddleFailure(e, 'refund cancel');
    }
    this.#logger.info(
      { ...fields, subscriptionId: a.subscription_id, outcome: 'cancelled' },
      'paddle webhook',
    );
    return 'cancelled';
  }

  /**
   * LR-17: Paddle makes a new customer when the buyer changes the email in its form. The
   * subscription is then credited to the user the api created its checkout for, read back from
   * Paddle, never from the event (a form opened with the public token carries any custom data).
   */
  async #relink(s: Subscription, occurredAt: Date, billing: BillingConfig) {
    let userId: string | undefined;
    try {
      userId = await this.#configured().paddle.checkoutOwner(s.id);
    } catch (e) {
      throw this.#paddleFailure(e, 'checkout owner');
    }
    if (userId === undefined) return 'unknown_customer';
    if (!(await relinkBillingCustomer(this.#db, userId, s.customer_id)))
      return 'second_subscription';
    return this.#apply(s, occurredAt, billing);
  }

  /** Stores a subscription's state as of `occurredAt` (older states never win). */
  #apply(s: Subscription, occurredAt: Date, billing: BillingConfig) {
    return applySubscriptionUpdate(this.#db, subscriptionUpdate(s, occurredAt, billing));
  }

  #configured(): { billing: BillingConfig; paddle: PaddleApi } {
    const billing = this.#config.billing;
    if (billing === undefined || this.#paddle === undefined) throw unavailable();
    return { billing, paddle: this.#paddle };
  }

  /** `rl:billing:{userId}`: each checkout or portal session is a Paddle API call. */
  #rateLimit(userId: string): Promise<void> {
    return enforce(() =>
      this.#limiter.fixedWindow(`rl:billing:${userId}`, BILLING.sessionsPerHour, HOUR_MS),
    );
  }

  #paddleFailure(e: unknown, action: string): unknown {
    if (e instanceof AppError) return e;
    if (!(e instanceof PaddleError)) return e;
    // Paddle's code names the problem (e.g. transaction_default_checkout_url_not_set) and holds
    // nothing secret; the key and the customer's email never reach the log.
    this.#logger.error({ action, status: e.status, code: e.code }, 'paddle call failed');
    return unavailable();
  }
}

function toResponse(billing: BillingConfig | undefined, row: Billing | undefined): BillingResponse {
  const available = billing !== undefined;
  if (row?.status === undefined || row.status === null)
    return { available, plan: 'none', subscription: null };
  const live = (BILLING.liveStatuses as readonly string[]).includes(row.status);
  // A live subscription at a price this api doesn't know (e.g. an old one) counts as Pro.
  const plan = planOfPrice(row.priceId, billing);
  return {
    available,
    plan: live ? (plan ?? 'pro') : 'none',
    subscription: {
      status: row.status,
      plan,
      period: row.period,
      currentPeriodEndsAt: row.currentPeriodEndsAt?.toISOString() ?? null,
      cancelsAt: row.cancelsAt?.toISOString() ?? null,
    },
  };
}
