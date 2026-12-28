// Store keys (FR-15.6, SEC-26): a buyer may paste the license key a seller's own store issued.
// The api asks that store whether the key is a live purchase of the listing's product, using the
// stores' public license endpoints (no seller credentials). Calls go from the api straight to two
// fixed hosts, like Paddle's: 10 s timeout, no redirects, nothing logged but the outcome.
import * as z from 'zod';

export type StoreName = 'gumroad' | 'lemonsqueezy';

/** `valid`: a paid, not refunded purchase of that product; `invalid`: anything else. */
export type StoreAnswer = 'valid' | 'invalid' | 'unavailable';

export interface StoreVerifier {
  check(store: StoreName, productId: string, key: string): Promise<StoreAnswer>;
}

export const STORE_URLS = {
  gumroad: 'https://api.gumroad.com/v2/licenses/verify',
  lemonsqueezy: 'https://api.lemonsqueezy.com/v1/licenses/validate',
} as const;

const TIMEOUT_MS = 10_000;

const GumroadSchema = z.object({
  success: z.boolean(),
  purchase: z
    .object({
      product_id: z.string().optional(),
      refunded: z.boolean().optional(),
      disputed: z.boolean().optional(),
      chargebacked: z.boolean().optional(),
      subscription_ended_at: z.string().nullish(),
      subscription_cancelled_at: z.string().nullish(),
      subscription_failed_at: z.string().nullish(),
    })
    .optional(),
});

const LemonSqueezySchema = z.object({
  valid: z.boolean(),
  license_key: z.object({ status: z.string() }).optional(),
  meta: z.object({ product_id: z.union([z.number(), z.string()]) }).optional(),
});

export class StoreClient implements StoreVerifier {
  readonly #fetch: typeof fetch;

  constructor(options: { fetch?: typeof fetch } = {}) {
    this.#fetch = options.fetch ?? fetch;
  }

  async check(store: StoreName, productId: string, key: string): Promise<StoreAnswer> {
    const body = new URLSearchParams(
      store === 'gumroad'
        ? // Don't count the check as a use of the key on Gumroad's side.
          { product_id: productId, license_key: key, increment_uses_count: 'false' }
        : { license_key: key },
    );
    let res: Response;
    try {
      res = await this.#fetch(STORE_URLS[store], {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      });
    } catch {
      return 'unavailable';
    }
    // Both answer 404 (Gumroad) or 400 (Lemon Squeezy) for an unknown key.
    if (res.status >= 500 || res.status === 429) return 'unavailable';
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      return res.ok ? 'unavailable' : 'invalid';
    }
    return store === 'gumroad' ? gumroadAnswer(json, productId) : lemonAnswer(json, productId);
  }
}

export function gumroadAnswer(json: unknown, productId: string): StoreAnswer {
  const parsed = GumroadSchema.safeParse(json);
  if (!parsed.success || !parsed.data.success) return 'invalid';
  const p = parsed.data.purchase;
  if (p === undefined) return 'invalid';
  if (p.product_id !== undefined && p.product_id !== productId) return 'invalid';
  const ended =
    p.refunded === true ||
    p.disputed === true ||
    p.chargebacked === true ||
    [p.subscription_ended_at, p.subscription_cancelled_at, p.subscription_failed_at].some(
      (v) => v !== null && v !== undefined && v !== '',
    );
  return ended ? 'invalid' : 'valid';
}

export function lemonAnswer(json: unknown, productId: string): StoreAnswer {
  const parsed = LemonSqueezySchema.safeParse(json);
  if (!parsed.success || !parsed.data.valid) return 'invalid';
  if (String(parsed.data.meta?.product_id ?? '') !== productId) return 'invalid';
  // OQ-113 (owner, 2026-11-23): a buyer's new key is `inactive` until activated somewhere, so it
  // counts; `expired`, `disabled` and anything unknown don't.
  const status = parsed.data.license_key?.status;
  return status === 'active' || status === 'inactive' ? 'valid' : 'invalid';
}
