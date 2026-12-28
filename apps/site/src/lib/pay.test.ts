import { describe, expect, it } from 'vitest';

import type { Prices } from './checkout.ts';
import { brandFor, money, SELLER, summaryFrom } from './pay.ts';

const DOTPANE: Prices = {
  pro: { monthly: 'pri_01pm', yearly: 'pri_01py' },
  max: { monthly: 'pri_01mm', yearly: 'pri_01my' },
  ultra: { monthly: 'pri_01um', yearly: 'pri_01uy' },
};
const SITE = { homeUrl: 'https://dotpane.com', supportEmail: 'support@dotpane.com' };

describe('the shared payment page (SITE-17)', () => {
  it('TC-SITE-027 names the product a transaction is for from its first price', () => {
    for (const id of ['pri_01pm', 'pri_01my', 'pri_01uy'])
      expect(brandFor(id, 'production', DOTPANE, SITE)).toEqual({
        id: 'dotpane',
        name: 'Dotpane',
        homeUrl: 'https://dotpane.com',
        supportEmail: 'support@dotpane.com',
      });
    expect(brandFor('pri_01kr0bsd5e9j0y429czw5455nk', 'production', DOTPANE, SITE)).toEqual({
      id: 'clipmer',
      name: 'Clipmer',
      homeUrl: 'https://clipmer.app',
      supportEmail: 'support@clipmer.app',
      done: 'Clipmer emails your licence key to the address you paid with.',
    });
    // Another product's live price means nothing in the sandbox.
    expect(brandFor('pri_01kr0bsd5e9j0y429czw5455nk', 'sandbox', DOTPANE, SITE)).toBe(SELLER);
    for (const id of [undefined, '', 'pri_01unknown'])
      expect(brandFor(id, 'production', DOTPANE, SITE)).toBe(SELLER);
    // The seller links nowhere and names no support address: the page can't know whose it is.
    expect(SELLER).toEqual({ id: 'seller', name: '0x99M' });
  });

  it('TC-SITE-027 shows the order from Paddle’s own totals', () => {
    expect(summaryFrom(undefined)).toBeUndefined();
    expect(summaryFrom({ totals: { total: 10 } })).toBeUndefined();
    expect(summaryFrom({ currency_code: 'usd', totals: { total: 10 } })).toBeUndefined();

    expect(
      summaryFrom({
        currency_code: 'USD',
        items: [
          {
            price_id: 'pri_01mm',
            product: { name: 'Dotpane Max' },
            billing_cycle: { interval: 'month', frequency: 1 },
          },
        ],
        totals: { subtotal: 19, discount: 3.8, tax: 3.04, total: 18.24 },
        recurring_totals: { total: 22.8 },
      }),
    ).toEqual({
      priceId: 'pri_01mm',
      product: 'Dotpane Max',
      subtotal: '$19.00',
      discount: '−$3.80',
      tax: '$3.04',
      total: '$18.24',
      recurring: 'Then $22.80 every month, until you cancel.',
      free: false,
    });

    // A one-time price in euros, without a product name.
    expect(
      summaryFrom({
        currency_code: 'EUR',
        items: [{ price_id: 'pri_x', price_name: 'Licence', billing_cycle: null }],
        totals: { subtotal: 9, discount: 0, tax: 1.71, total: 10.71 },
      }),
    ).toMatchObject({
      product: 'Licence',
      discount: undefined,
      total: '€10.71',
      recurring: undefined,
      free: false,
    });

    // A card update on a subscription charges nothing now; odd values never throw.
    expect(
      summaryFrom({
        currency_code: 'GBP',
        items: [{ product: { name: 3 }, billing_cycle: { interval: 'year', frequency: 2 } }],
        totals: { subtotal: 'x', tax: null, total: 0 },
        recurring_totals: { total: 190 },
      }),
    ).toMatchObject({
      product: 'Your order',
      subtotal: '£0.00',
      tax: '£0.00',
      total: '£0.00',
      recurring: 'Then £190.00 every 2 years, until you cancel.',
      free: true,
    });
    expect(
      summaryFrom({
        currency_code: 'USD',
        items: [{ billing_cycle: { interval: 'fortnight' } }],
        totals: { total: 5 },
        recurring_totals: { total: 5 },
      })?.recurring,
    ).toBeUndefined();
  });

  it('formats money in the currency Paddle names', () => {
    expect(money(22.8, 'USD')).toBe('$22.80');
    expect(money(1000, 'JPY')).toBe('¥1,000');
  });
});
