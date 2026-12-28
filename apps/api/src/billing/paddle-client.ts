// The few Paddle Billing API calls Dotpane makes (OQ-83): find or create a customer, create a
// checkout transaction, open a customer-portal session, switch a subscription's price (FR-12.6),
// move a subscription's next payment a month later (a free month, FR-16.8), cancel a
// subscription. Plain fetch with
// the API key as a Bearer token; the key never appears in a log line or an error message.
import type { BillingConfig } from '../config/env.ts';

/** A subscription's next payment, as Paddle has it (LR-35). */
export interface NextBill {
  at: Date;
  /** When the current billing period started; null if Paddle didn't say. */
  periodStartsAt: Date | null;
}

export interface PaddleApi {
  /** The Paddle customer id (`ctm_…`) for this email, created if Paddle has none. */
  customerFor(email: string): Promise<string>;
  /** A draft transaction for one plan's price; returns its id (`txn_…`). */
  createTransaction(input: {
    customerId: string;
    priceId: string;
    userId: string;
  }): Promise<string>;
  /** A one-time link to Paddle's customer portal for this customer. */
  portalUrl(customerId: string, subscriptionIds: readonly string[]): Promise<string>;
  /**
   * Replaces the subscription's one item with `priceId`, charging the prorated difference now; if
   * that payment fails, Paddle keeps the old price. Returns Paddle's updated subscription entity.
   */
  changePrice(subscriptionId: string, priceId: string): Promise<unknown>;
  /** Cancels a subscription now (account deletion). */
  cancelNow(subscriptionId: string): Promise<void>;
  /**
   * LR-17: the Dotpane user a subscription was bought for, read from the transaction that
   * started it, and only when the api itself created that transaction (`origin: api`), since a
   * checkout opened with the public client token can carry any `custom_data`.
   */
  checkoutOwner(subscriptionId: string): Promise<string | undefined>;
  /**
   * LR-36: the customer's subscriptions as Paddle has them now (raw entities, newest first, at
   * most 50), for `billing sync`. The caller validates each one.
   */
  customerSubscriptions(customerId: string): Promise<unknown[]>;
  /**
   * A free month (FR-16.8), first half: the subscription's next payment date and the start of
   * its current billing period. Refused (`not_billable`) unless the subscription is active or
   * trialing and has a next payment.
   */
  nextBill(subscriptionId: string): Promise<NextBill>;
  /**
   * A free month, second half: sets the next payment to `to` at no charge
   * (`proration_billing_mode: do_not_bill`). Paddle refuses changes to a past_due subscription.
   * LR-35: the caller saves `to` before calling, so a change Paddle made but answered late is
   * recognised on the next try instead of being made again.
   */
  moveNextBill(subscriptionId: string, to: Date): Promise<void>;
}

/** The same day one calendar month later (UTC), or the month's last day when it has no such day. */
export function addCalendarMonth(date: Date): Date {
  const next = new Date(date.getTime());
  const day = date.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

/** Paddle answered with an error, or could not be reached. `code` is Paddle's error code. */
export class PaddleError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(`paddle ${String(status)} ${code}`);
    this.name = 'PaddleError';
    this.status = status;
    this.code = code;
  }
}

export const PADDLE_API_URLS = {
  sandbox: 'https://sandbox-api.paddle.com',
  production: 'https://api.paddle.com',
} as const;

const TIMEOUT_MS = 10_000;
const CUSTOMER_ID = /^ctm_[a-z0-9]+$/;
const TRANSACTION_ID = /^txn_[a-z0-9]+$/;
const SUBSCRIPTION_ID = /^sub_[a-z0-9]+$/;

interface PaddleErrorBody {
  error?: { code?: unknown; detail?: unknown };
}

export interface PaddleClientOptions {
  /** Overrides the base URL picked from the environment (tests). */
  baseUrl?: string;
  fetch?: typeof fetch;
}

export class PaddleClient implements PaddleApi {
  readonly #baseUrl: string;
  readonly #apiKey: string;
  readonly #checkoutUrl: string;
  readonly #fetch: typeof fetch;

  constructor(config: BillingConfig, options: PaddleClientOptions = {}) {
    this.#baseUrl = options.baseUrl ?? PADDLE_API_URLS[config.environment];
    this.#apiKey = config.apiKey;
    this.#checkoutUrl = config.checkoutUrl;
    this.#fetch = options.fetch ?? fetch;
  }

  async customerFor(email: string): Promise<string> {
    const found = await this.#call('GET', `/customers?email=${encodeURIComponent(email)}`);
    // LR-36: the customer whose email is this one, not just the first Paddle lists.
    const existing = customerWithEmail(found, email);
    if (existing !== undefined) return existing;
    try {
      const created = await this.#call('POST', '/customers', { email });
      const id = dataId(created, CUSTOMER_ID);
      if (id !== undefined) return id;
      throw new PaddleError(502, 'unexpected_response');
    } catch (e) {
      // Archived customers don't show in the list but still own the email; Paddle names the id.
      if (e instanceof PaddleConflict) {
        const id = /\b(ctm_[a-z0-9]+)\b/.exec(e.detail)?.[1];
        if (id !== undefined) return id;
      }
      throw e;
    }
  }

  async createTransaction(input: {
    customerId: string;
    priceId: string;
    userId: string;
  }): Promise<string> {
    const body = await this.#call('POST', '/transactions', {
      items: [{ price_id: input.priceId, quantity: 1 }],
      customer_id: input.customerId,
      custom_data: { user_id: input.userId },
      collection_mode: 'automatic',
      // Dotpane's own page in Paddle's links for this transaction (its emails too), not the
      // account's default payment link, which every product in the account shares.
      checkout: { url: this.#checkoutUrl },
    });
    const id = dataId(body, TRANSACTION_ID);
    if (id === undefined) throw new PaddleError(502, 'unexpected_response');
    return id;
  }

  async portalUrl(customerId: string, subscriptionIds: readonly string[]): Promise<string> {
    const body = await this.#call(
      'POST',
      `/customers/${encodeURIComponent(customerId)}/portal-sessions`,
      subscriptionIds.length > 0 ? { subscription_ids: subscriptionIds } : {},
    );
    const url = (body as { data?: { urls?: { general?: { overview?: unknown } } } }).data?.urls
      ?.general?.overview;
    if (typeof url !== 'string' || !url.startsWith('https://'))
      throw new PaddleError(502, 'unexpected_response');
    return url;
  }

  async changePrice(subscriptionId: string, priceId: string): Promise<unknown> {
    const body = await this.#call('PATCH', `/subscriptions/${encodeURIComponent(subscriptionId)}`, {
      items: [{ price_id: priceId, quantity: 1 }],
      proration_billing_mode: 'prorated_immediately',
      on_payment_failure: 'prevent_change',
    });
    const data = (body as { data?: unknown } | undefined)?.data;
    if (dataId(body, SUBSCRIPTION_ID) === undefined)
      throw new PaddleError(502, 'unexpected_response');
    return data;
  }

  async customerSubscriptions(customerId: string): Promise<unknown[]> {
    if (!CUSTOMER_ID.test(customerId)) throw new PaddleError(400, 'bad_customer_id');
    const body = (await this.#call(
      'GET',
      `/subscriptions?customer_id=${customerId}&order_by=id[DESC]&per_page=50`,
    )) as { data?: unknown } | undefined;
    if (!Array.isArray(body?.data)) throw new PaddleError(502, 'unexpected_response');
    return body.data as unknown[];
  }

  async nextBill(subscriptionId: string): Promise<NextBill> {
    const current = (await this.#call(
      'GET',
      `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    )) as
      | {
          data?: {
            status?: unknown;
            next_billed_at?: unknown;
            current_billing_period?: { starts_at?: unknown } | null;
          };
        }
      | undefined;
    const status = current?.data?.status;
    const next = current?.data?.next_billed_at;
    if ((status !== 'active' && status !== 'trialing') || typeof next !== 'string')
      throw new PaddleError(409, 'not_billable');
    const at = new Date(next);
    if (Number.isNaN(at.getTime())) throw new PaddleError(502, 'unexpected_response');
    const starts = current?.data?.current_billing_period?.starts_at;
    const periodStartsAt = typeof starts === 'string' ? new Date(starts) : null;
    if (periodStartsAt !== null && Number.isNaN(periodStartsAt.getTime()))
      throw new PaddleError(502, 'unexpected_response');
    return { at, periodStartsAt };
  }

  async moveNextBill(subscriptionId: string, to: Date): Promise<void> {
    const body = await this.#call('PATCH', `/subscriptions/${encodeURIComponent(subscriptionId)}`, {
      next_billed_at: to.toISOString(),
      proration_billing_mode: 'do_not_bill',
    });
    if (dataId(body, SUBSCRIPTION_ID) === undefined)
      throw new PaddleError(502, 'unexpected_response');
  }

  async checkoutOwner(subscriptionId: string): Promise<string | undefined> {
    const body = (await this.#call(
      'GET',
      `/transactions?subscription_id=${encodeURIComponent(subscriptionId)}&origin=api&order_by=created_at[ASC]&per_page=1`,
    )) as { data?: { origin?: unknown; subscription_id?: unknown; custom_data?: unknown }[] };
    const first = Array.isArray(body.data) ? body.data[0] : undefined;
    if (first?.origin !== 'api' || first.subscription_id !== subscriptionId) return undefined;
    const userId = (first.custom_data as { user_id?: unknown } | null | undefined)?.user_id;
    return typeof userId === 'string' && /^[0-9a-f-]{36}$/.test(userId) ? userId : undefined;
  }

  async cancelNow(subscriptionId: string): Promise<void> {
    try {
      await this.#call('POST', `/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {
        effective_from: 'immediately',
      });
    } catch (e) {
      // Already cancelled at Paddle: nothing left to do.
      if (e instanceof PaddleError && e.code === 'subscription_locked_canceled') return;
      throw e;
    }
  }

  async #call(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await this.#fetch(`${this.#baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.#apiKey}`,
          accept: 'application/json',
          'paddle-version': '1',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      });
    } catch {
      throw new PaddleError(503, 'unreachable');
    }
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      json = undefined;
    }
    if (res.ok) return json;
    const error = (json as PaddleErrorBody | undefined)?.error;
    const code = typeof error?.code === 'string' ? error.code : 'unknown';
    if (res.status === 409 && code === 'customer_already_exists')
      throw new PaddleConflict(typeof error?.detail === 'string' ? error.detail : '');
    throw new PaddleError(res.status, code);
  }
}

class PaddleConflict extends PaddleError {
  readonly detail: string;
  constructor(detail: string) {
    super(409, 'customer_already_exists');
    this.detail = detail;
  }
}

function dataId(body: unknown, pattern: RegExp): string | undefined {
  const id = (body as { data?: { id?: unknown } } | undefined)?.data?.id;
  return typeof id === 'string' && pattern.test(id) ? id : undefined;
}

function customerWithEmail(body: unknown, email: string): string | undefined {
  const list = (body as { data?: unknown } | undefined)?.data;
  if (!Array.isArray(list)) return undefined;
  const wanted = email.trim().toLowerCase();
  for (const item of list) {
    const c = item as { id?: unknown; email?: unknown } | undefined;
    if (
      typeof c?.id === 'string' &&
      CUSTOMER_ID.test(c.id) &&
      typeof c.email === 'string' &&
      c.email.trim().toLowerCase() === wanted
    )
      return c.id;
  }
  return undefined;
}
