// An in-memory stand-in for Paddle's API (OQ-83), recording every call.
import { hmacSign } from '@dotpane/crypto';

import { type NextBill, type PaddleApi, PaddleError } from '../billing/paddle-client.ts';
import { testKey } from './env.ts';

/** Pro's prices (`month`, `year`), Max's (`maxMonth`, `maxYear`) and Ultra's. */
export const PADDLE_TEST_PRICES = {
  month: 'pri_01monthly000000000000000a',
  year: 'pri_01yearly0000000000000000a',
  maxMonth: 'pri_01maxmonthly0000000000000a',
  maxYear: 'pri_01maxyearly00000000000000a',
  ultraMonth: 'pri_01ultramonthly00000000000a',
  ultraYear: 'pri_01ultrayearly000000000000a',
} as const;

/** A complete PADDLE_* configuration; every value is a throwaway. */
export function paddleTestEnv(): Record<string, string> {
  return {
    PADDLE_ENV: 'sandbox',
    PADDLE_API_KEY: `pdl_sdbx_apikey_${testKey('paddle-api').slice(0, 40)}`,
    PADDLE_WEBHOOK_SECRET: `pdl_ntfset_${testKey('paddle-webhook').slice(0, 32)}`,
    PADDLE_PRICE_MONTHLY: PADDLE_TEST_PRICES.month,
    PADDLE_PRICE_YEARLY: PADDLE_TEST_PRICES.year,
    PADDLE_PRICE_MAX_MONTHLY: PADDLE_TEST_PRICES.maxMonth,
    PADDLE_PRICE_MAX_YEARLY: PADDLE_TEST_PRICES.maxYear,
    PADDLE_PRICE_ULTRA_MONTHLY: PADDLE_TEST_PRICES.ultraMonth,
    PADDLE_PRICE_ULTRA_YEARLY: PADDLE_TEST_PRICES.ultraYear,
  };
}

export class FakePaddle implements PaddleApi {
  readonly customers = new Map<string, string>();
  readonly transactions: { id: string; customerId: string; priceId: string; userId: string }[] = [];
  readonly portals: { customerId: string; subscriptionIds: readonly string[] }[] = [];
  readonly cancelled: string[] = [];
  readonly priceChanges: { subscriptionId: string; priceId: string }[] = [];
  /** Free months (FR-16.8): each subscription whose next payment moved, and to when. */
  readonly postponed: { subscriptionId: string; from: Date; to: Date }[] = [];
  /** Next payment dates `nextBill` knows; any other subscription is `not_billable`. */
  readonly nextBilledAt = new Map<string, Date>();
  /** When each subscription's current billing period started, if set (LR-35). */
  readonly periodStarts = new Map<string, Date>();
  /** Subscriptions whose next `moveNextBill` fails with this Paddle error code. */
  readonly failFor = new Map<string, string>();
  /**
   * LR-35: subscriptions whose next `moveNextBill` makes the change and then fails as if Paddle's
   * answer never arrived.
   */
  readonly loseAnswerFor = new Set<string>();
  /**
   * Subscriptions `changePrice` knows; it answers with the updated entity for these, as Paddle
   * does, and with an unexpected shape for any other.
   */
  readonly subscriptions = new Map<string, { customerId: string; endsAt: Date }>();
  /** What `changePrice` reports as the update time. */
  now = new Date();
  /** LR-17: subscriptions started by a transaction the api created, and for which user. */
  readonly checkoutOwners = new Map<string, string>();
  customerLookups = 0;
  /** The next call throws this Paddle error code. */
  failNext: string | undefined;

  #fail(): void {
    if (this.failNext === undefined) return;
    const code = this.failNext;
    this.failNext = undefined;
    throw new PaddleError(400, code);
  }

  customerFor(email: string): Promise<string> {
    this.#fail();
    this.customerLookups++;
    let id = this.customers.get(email);
    if (id === undefined) {
      id = `ctm_${'0'.repeat(20)}${String(this.customers.size + 1).padStart(6, '0')}`;
      this.customers.set(email, id);
    }
    return Promise.resolve(id);
  }

  createTransaction(input: { customerId: string; priceId: string; userId: string }) {
    this.#fail();
    const id = `txn_${String(this.transactions.length + 1).padStart(26, '0')}`;
    this.transactions.push({ id, ...input });
    return Promise.resolve(id);
  }

  portalUrl(customerId: string, subscriptionIds: readonly string[]): Promise<string> {
    this.#fail();
    this.portals.push({ customerId, subscriptionIds });
    return Promise.resolve(`https://customer-portal.paddle.com/cpl_test?customer=${customerId}`);
  }

  changePrice(subscriptionId: string, priceId: string): Promise<unknown> {
    this.#fail();
    this.priceChanges.push({ subscriptionId, priceId });
    const known = this.subscriptions.get(subscriptionId);
    if (known === undefined) return Promise.resolve({ id: subscriptionId });
    const yearly =
      priceId === PADDLE_TEST_PRICES.year ||
      priceId === PADDLE_TEST_PRICES.maxYear ||
      priceId === PADDLE_TEST_PRICES.ultraYear;
    return Promise.resolve({
      id: subscriptionId,
      status: 'active',
      customer_id: known.customerId,
      items: [{ price: { id: priceId }, quantity: 1, status: 'active' }],
      billing_cycle: { interval: yearly ? 'year' : 'month', frequency: 1 },
      current_billing_period: {
        starts_at: this.now.toISOString(),
        ends_at: known.endsAt.toISOString(),
      },
      scheduled_change: null,
      updated_at: this.now.toISOString(),
    });
  }

  /** LR-36: what `customerSubscriptions` answers per customer (raw entities). */
  readonly customerSubs = new Map<string, unknown[]>();

  customerSubscriptions(customerId: string): Promise<unknown[]> {
    this.#fail();
    return Promise.resolve(this.customerSubs.get(customerId) ?? []);
  }

  nextBill(subscriptionId: string): Promise<NextBill> {
    this.#fail();
    const at = this.nextBilledAt.get(subscriptionId);
    if (at === undefined) return Promise.reject(new PaddleError(409, 'not_billable'));
    return Promise.resolve({ at, periodStartsAt: this.periodStarts.get(subscriptionId) ?? null });
  }

  moveNextBill(subscriptionId: string, to: Date): Promise<void> {
    this.#fail();
    const code = this.failFor.get(subscriptionId);
    if (code !== undefined) {
      this.failFor.delete(subscriptionId);
      return Promise.reject(new PaddleError(400, code));
    }
    const from = this.nextBilledAt.get(subscriptionId);
    if (from === undefined) return Promise.reject(new PaddleError(409, 'not_billable'));
    this.nextBilledAt.set(subscriptionId, to);
    this.postponed.push({ subscriptionId, from, to });
    if (this.loseAnswerFor.delete(subscriptionId))
      return Promise.reject(new PaddleError(503, 'unreachable'));
    return Promise.resolve();
  }

  checkoutOwner(subscriptionId: string): Promise<string | undefined> {
    this.#fail();
    return Promise.resolve(this.checkoutOwners.get(subscriptionId));
  }

  cancelNow(subscriptionId: string): Promise<void> {
    this.#fail();
    this.cancelled.push(subscriptionId);
    return Promise.resolve();
  }
}

/** A `Paddle-Signature` header for `body`, as Paddle computes it. */
export function paddleSignature(body: string, secret: string, at: Date): string {
  const ts = String(Math.floor(at.getTime() / 1000));
  const h1 = hmacSign(Buffer.from(secret, 'utf8'), `${ts}:${body}`);
  return `ts=${ts};h1=${h1}`;
}

/** A subscription webhook event in Paddle's shape (trimmed to the fields Dotpane reads). */
export function subscriptionEvent(input: {
  eventId?: string;
  type?: string;
  occurredAt: Date;
  subscriptionId?: string;
  customerId: string;
  status: string;
  priceId: string;
  interval?: 'month' | 'year';
  endsAt?: Date | null;
  cancelAt?: Date | null;
}): string {
  return JSON.stringify({
    event_id: input.eventId ?? `evt_${String(input.occurredAt.getTime())}`,
    event_type: input.type ?? 'subscription.updated',
    occurred_at: input.occurredAt.toISOString().replace('Z', '123Z'),
    notification_id: 'ntf_test',
    data: {
      id: input.subscriptionId ?? 'sub_01test0000000000000000000a',
      status: input.status,
      customer_id: input.customerId,
      items: [{ price: { id: input.priceId }, quantity: 1, status: 'active' }],
      billing_cycle: { interval: input.interval ?? 'month', frequency: 1 },
      current_billing_period:
        input.endsAt === null || input.endsAt === undefined
          ? null
          : { starts_at: input.occurredAt.toISOString(), ends_at: input.endsAt.toISOString() },
      scheduled_change:
        input.cancelAt === null || input.cancelAt === undefined
          ? null
          : { action: 'cancel', effective_at: input.cancelAt.toISOString(), resume_at: null },
      custom_data: null,
    },
  });
}
