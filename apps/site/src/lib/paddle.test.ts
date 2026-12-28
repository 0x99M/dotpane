import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { paddleOpensItself, periodText, planFrom, priceOf, transactionFrom } from './checkout.ts';
import { PADDLE_VARIABLES, parsePaddle } from './paddle.ts';

/** Built at runtime, so no token-shaped literal is committed (gitleaks). */
const fakeToken = (prefix: 'test' | 'live') => `${prefix}_${'x0'.repeat(13)}x`;

const SANDBOX = {
  PADDLE_ENV: 'sandbox',
  PADDLE_CLIENT_TOKEN: fakeToken('test'),
  PADDLE_PRICE_MONTHLY: 'pri_01monthly0000000000000000',
  PADDLE_PRICE_YEARLY: 'pri_01yearly00000000000000000',
  PADDLE_PRICE_MAX_MONTHLY: 'pri_01maxmonthly0000000000000',
  PADDLE_PRICE_MAX_YEARLY: 'pri_01maxyearly00000000000000',
  PADDLE_PRICE_ULTRA_MONTHLY: 'pri_01ultramonthly00000000000',
  PADDLE_PRICE_ULTRA_YEARLY: 'pri_01ultrayearly000000000000',
};

describe('Paddle build variables', () => {
  it('TC-SITE-020 all unset (or empty) switches payments off', () => {
    expect(parsePaddle({})).toBeUndefined();
    expect(parsePaddle(Object.fromEntries(PADDLE_VARIABLES.map((n) => [n, ' '])))).toBeUndefined();
  });

  it('TC-SITE-020 a full, matching set is read', () => {
    expect(parsePaddle(SANDBOX)).toEqual({
      env: 'sandbox',
      token: SANDBOX.PADDLE_CLIENT_TOKEN,
      prices: {
        pro: { monthly: SANDBOX.PADDLE_PRICE_MONTHLY, yearly: SANDBOX.PADDLE_PRICE_YEARLY },
        max: { monthly: SANDBOX.PADDLE_PRICE_MAX_MONTHLY, yearly: SANDBOX.PADDLE_PRICE_MAX_YEARLY },
        ultra: {
          monthly: SANDBOX.PADDLE_PRICE_ULTRA_MONTHLY,
          yearly: SANDBOX.PADDLE_PRICE_ULTRA_YEARLY,
        },
      },
    });
    expect(
      parsePaddle({ ...SANDBOX, PADDLE_ENV: 'production', PADDLE_CLIENT_TOKEN: fakeToken('live') })
        ?.env,
    ).toBe('production');
  });

  it('TC-SITE-020 a partial set fails with the missing names and never a value', () => {
    const partial: Record<string, string> = { ...SANDBOX };
    delete partial['PADDLE_PRICE_YEARLY'];
    expect(() => parsePaddle(partial)).toThrow(
      'Set all eight Paddle variables or none; missing: PADDLE_PRICE_YEARLY',
    );
    const bad = { ...SANDBOX, PADDLE_ENV: 'staging', PADDLE_PRICE_MONTHLY: 'price_1' };
    const message = (() => {
      try {
        parsePaddle(bad);
        return 'did not throw';
      } catch (e) {
        return String(e);
      }
    })();
    expect(message).toContain('PADDLE_ENV must be "sandbox" or "production"');
    expect(message).toContain('PADDLE_PRICE_MONTHLY is not a Paddle price id');
    expect(message).not.toContain('staging');
    expect(message).not.toContain('price_1');
    expect(message).not.toContain(SANDBOX.PADDLE_CLIENT_TOKEN);
  });

  it('TC-SITE-020 refuses a token for the other environment, a malformed token or one price twice', () => {
    expect(() => parsePaddle({ ...SANDBOX, PADDLE_CLIENT_TOKEN: fakeToken('live') })).toThrow(
      /does not match PADDLE_ENV/,
    );
    expect(() => parsePaddle({ ...SANDBOX, PADDLE_ENV: 'production' })).toThrow(
      /does not match PADDLE_ENV/,
    );
    expect(() => parsePaddle({ ...SANDBOX, PADDLE_CLIENT_TOKEN: 'pdl_sdbx_apikey_x' })).toThrow(
      /not a Paddle client-side token/,
    );
    expect(() =>
      parsePaddle({ ...SANDBOX, PADDLE_PRICE_YEARLY: SANDBOX.PADDLE_PRICE_MONTHLY }),
    ).toThrow(/same price/);
    // Max reusing a Pro price would show one plan's checkout as the other.
    expect(() =>
      parsePaddle({ ...SANDBOX, PADDLE_PRICE_MAX_YEARLY: SANDBOX.PADDLE_PRICE_YEARLY }),
    ).toThrow(/same price/);
    expect(() => parsePaddle({ ...SANDBOX, PADDLE_PRICE_MAX_MONTHLY: 'price_x' })).toThrow(
      /PADDLE_PRICE_MAX_MONTHLY is not a Paddle price id/,
    );
    // Ultra too (PRD FR-12.8).
    expect(() =>
      parsePaddle({ ...SANDBOX, PADDLE_PRICE_ULTRA_MONTHLY: SANDBOX.PADDLE_PRICE_MAX_MONTHLY }),
    ).toThrow(/same price/);
    expect(() => parsePaddle({ ...SANDBOX, PADDLE_PRICE_ULTRA_YEARLY: 'price_u' })).toThrow(
      /PADDLE_PRICE_ULTRA_YEARLY is not a Paddle price id/,
    );
  });
});

describe('checkout page script', () => {
  it('TC-SITE-023 opens only a transaction id in its own ?txn=', () => {
    expect(transactionFrom('?txn=txn_01hv8wptq8987qeep44cyrewp9')).toBe(
      'txn_01hv8wptq8987qeep44cyrewp9',
    );
    for (const bad of [
      '',
      '?txn=',
      '?txn=TXN_01HV8WPTQ8987QEEP44CYREWP9',
      '?txn=txn_short',
      '?txn=txn_01hv8wptq8987qeep44cyrewp9%22%3E',
      '?txn=sub_01hv8wptq8987qeep44cyrewp9',
      `?txn=txn_${'a'.repeat(65)}`,
      '?_ptxn=txn_01hv8wptq8987qeep44cyrewp9',
    ])
      expect(transactionFrom(bad), bad).toBeUndefined();
  });

  it('TC-SITE-023 leaves Paddle’s own ?_ptxn= links to Paddle.js', () => {
    expect(paddleOpensItself('?_ptxn=txn_01hv8wptq8987qeep44cyrewp9')).toBe(true);
    expect(paddleOpensItself('?txn=txn_01hv8wptq8987qeep44cyrewp9')).toBe(false);
  });

  it('TC-SITE-023 maps the checkout’s price to the plan and period it shows', () => {
    const prices = {
      pro: { monthly: 'pri_m', yearly: 'pri_y' },
      max: { monthly: 'pri_xm', yearly: 'pri_xy' },
      ultra: { monthly: 'pri_um', yearly: 'pri_uy' },
    };
    expect(priceOf('pri_m', prices)).toEqual({ plan: 'pro', period: 'monthly' });
    expect(priceOf('pri_y', prices)).toEqual({ plan: 'pro', period: 'yearly' });
    expect(priceOf('pri_xm', prices)).toEqual({ plan: 'max', period: 'monthly' });
    expect(priceOf('pri_xy', prices)).toEqual({ plan: 'max', period: 'yearly' });
    expect(priceOf('pri_um', prices)).toEqual({ plan: 'ultra', period: 'monthly' });
    expect(priceOf('pri_uy', prices)).toEqual({ plan: 'ultra', period: 'yearly' });
    expect(priceOf('pri_other', prices)).toBeUndefined();
    expect(priceOf(undefined, prices)).toBeUndefined();
    expect(periodText('monthly')).toMatchObject({ price: '$9', per: 'a month' });
    expect(periodText('yearly')).toMatchObject({ price: '$90', per: 'a year' });
    expect(periodText('yearly').note).toContain('$7.50 a month');
    expect(periodText('monthly', 'max')).toMatchObject({ price: '$19', per: 'a month' });
    expect(periodText('yearly', 'max')).toMatchObject({ price: '$190', per: 'a year' });
    expect(periodText('yearly', 'max').note).toContain('$15.83 a month');
    expect(periodText('monthly', 'ultra')).toMatchObject({ price: '$39', per: 'a month' });
    expect(periodText('yearly', 'ultra')).toMatchObject({ price: '$390', per: 'a year' });
    expect(periodText('yearly', 'ultra').note).toContain('$32.50 a month');
  });

  it('TC-SITE-023 shows the plan the app named until Paddle says which price it is', () => {
    expect(planFrom('?txn=txn_01hv8wptq8987qeep44cyrewp9&plan=max')).toBe('max');
    expect(planFrom('?txn=txn_01hv8wptq8987qeep44cyrewp9&plan=ultra')).toBe('ultra');
    for (const other of ['', '?plan=pro', '?plan=MAX', '?plan=ULTRA', '?plan=gold', '?plan=max%22'])
      expect(planFrom(other), other).toBe('pro');
  });
});

describe('Paddle form settings', () => {
  it('TC-SITE-023 both payment pages keep the email fixed in Paddle’s form (LR-17)', () => {
    for (const page of ['components/sales/Checkout', 'pages/pay']) {
      const source = readFileSync(new URL(`../${page}.astro`, import.meta.url), 'utf8');
      const settings = /settings:\s*\{([^}]*)\}/.exec(source)?.[1] ?? '';
      expect(settings, page).toMatch(/\ballowLogout:\s*false\b/);
    }
  });
});
