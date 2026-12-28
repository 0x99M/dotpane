// What the shared payment page, /pay, decides (SITE.md §5, SITE-17), as pure functions so they
// are unit-tested (pay.test.ts). Runs in the browser: nothing here may read process.env.
//
// The live Paddle account sells several products (Dotpane, Clipmer, …) and has one default
// payment link, which Paddle's own emails use (abandoned checkouts, card updates). That link
// is /pay: Paddle.js opens the `?_ptxn=` transaction, and the page names the product the
// transaction is for, from its first price, and shows the order from Paddle's own numbers.
import { priceOf, type Prices } from './checkout.ts';

export type BrandId = 'dotpane' | 'clipmer' | 'seller';

export interface Brand {
  id: BrandId;
  /** The header's name. */
  name: string;
  /** The product's own site, linked once the payment is done. */
  homeUrl?: string;
  /** Where a buyer asks about this payment, shown once the product is known. */
  supportEmail?: string;
  /** What happens next, shown once the payment is done. */
  done?: string;
}

type Env = 'sandbox' | 'production';

/** Products of the same Paddle account that aren't Dotpane, by their price ids. */
export const OTHER_PRODUCTS: readonly {
  brand: Brand;
  prices: Readonly<Record<Env, readonly string[]>>;
}[] = [
  {
    // From Clipmer's public repository: its webhook emails the licence key to the buyer.
    brand: {
      id: 'clipmer',
      name: 'Clipmer',
      homeUrl: 'https://clipmer.app',
      supportEmail: 'support@clipmer.app',
      done: 'Clipmer emails your licence key to the address you paid with.',
    },
    prices: { production: ['pri_01kr0bsd5e9j0y429czw5455nk'], sandbox: [] },
  },
];

/** The seller, for a price that belongs to no product named here. */
export const SELLER: Brand = { id: 'seller', name: '0x99M' };

/** Whose payment this is, from the transaction's first price. */
export function brandFor(
  priceId: string | undefined,
  env: Env,
  dotpane: Prices,
  dotpaneSite: { homeUrl: string; supportEmail: string },
): Brand {
  if (priceId === undefined || priceId === '') return SELLER;
  if (priceOf(priceId, dotpane) !== undefined)
    return { id: 'dotpane', name: 'Dotpane', ...dotpaneSite };
  for (const other of OTHER_PRODUCTS) if (other.prices[env].includes(priceId)) return other.brand;
  return SELLER;
}

/** The part of a Paddle.js checkout event the page reads; everything is optional. */
export interface CheckoutData {
  currency_code?: unknown;
  items?: {
    price_id?: unknown;
    price_name?: unknown;
    product?: { name?: unknown } | null;
    billing_cycle?: { interval?: unknown; frequency?: unknown } | null;
  }[];
  totals?: { subtotal?: unknown; discount?: unknown; tax?: unknown; total?: unknown } | null;
  recurring_totals?: { total?: unknown } | null;
}

export interface Summary {
  priceId: string | undefined;
  product: string;
  subtotal: string;
  /** Undefined without a discount. */
  discount: string | undefined;
  tax: string;
  total: string;
  /** "Then $22.80 every month", for a recurring price; undefined for a one-time one. */
  recurring: string | undefined;
  /** Nothing is charged now (a card update on a subscription, a 100% discount). */
  free: boolean;
}

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const text = (v: unknown, max = 120): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : undefined;

/** Paddle.js totals are in the currency's main unit (22.8 is $22.80). */
export function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

function every(interval: unknown, frequency: unknown): string | undefined {
  const unit = text(interval, 10);
  if (unit === undefined || !['day', 'week', 'month', 'year'].includes(unit)) return undefined;
  const n = num(frequency) ?? 1;
  return n === 1 ? `every ${unit}` : `every ${String(n)} ${unit}s`;
}

/** The order card's lines from a checkout event, or undefined when it has no totals yet. */
export function summaryFrom(data: CheckoutData | undefined): Summary | undefined {
  const totals = data?.totals ?? undefined;
  const total = num(totals?.total);
  const currency = text(data?.currency_code, 3);
  if (total === undefined || currency === undefined || !/^[A-Z]{3}$/.test(currency))
    return undefined;
  const item = data?.items?.[0];
  const discount = num(totals?.discount) ?? 0;
  const recurringTotal = num(data?.recurring_totals?.total);
  const cadence = every(item?.billing_cycle?.interval, item?.billing_cycle?.frequency);
  return {
    priceId: text(item?.price_id, 100),
    product: text(item?.product?.name) ?? text(item?.price_name) ?? 'Your order',
    subtotal: money(num(totals?.subtotal) ?? total, currency),
    discount: discount > 0 ? `−${money(discount, currency)}` : undefined,
    tax: money(num(totals?.tax) ?? 0, currency),
    total: money(total, currency),
    recurring:
      cadence !== undefined && recurringTotal !== undefined
        ? `Then ${money(recurringTotal, currency)} ${cadence}, until you cancel.`
        : undefined,
    free: total === 0,
  };
}
