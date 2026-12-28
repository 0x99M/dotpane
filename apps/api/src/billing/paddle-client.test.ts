import { afterEach, describe, expect, it, vi } from 'vitest';

import type { BillingConfig } from '../config/env.ts';
import { PaddleClient, PaddleError } from './paddle-client.ts';

const CONFIG: BillingConfig = {
  environment: 'sandbox',
  apiKey: 'pdl_sdbx_apikey_unit-test-key',
  webhookSecret: 'pdl_ntfset_unit',
  prices: {
    pro: { month: 'pri_01month', year: 'pri_01year' },
    max: { month: 'pri_01maxmonth', year: 'pri_01maxyear' },
    ultra: { month: 'pri_01ultramonth', year: 'pri_01ultrayear' },
  },
  checkoutUrl: 'https://dotpane.com/checkout',
};

interface Seen {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A fetch that answers from a list of [status, body] and records each request. */
function fakeFetch(answers: [number, unknown][]) {
  const seen: Seen[] = [];
  const impl = (input: string | URL | Request, init?: RequestInit) => {
    seen.push({
      method: init?.method ?? 'GET',
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    const next = answers.shift();
    if (next === undefined) return Promise.reject(new TypeError('fetch failed'));
    return Promise.resolve(
      new Response(JSON.stringify(next[1]), {
        status: next[0],
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  const fetchImpl: typeof fetch = impl;
  return { seen, fetch: fetchImpl };
}

describe('PaddleClient (OQ-83)', () => {
  it('TC-BIL-014 calls the sandbox API with the key, version header and documented bodies', async () => {
    const f = fakeFetch([
      [200, { data: [] }],
      [201, { data: { id: 'ctm_01new' } }],
      [
        201,
        {
          data: {
            id: 'txn_01abc',
            checkout: { url: 'https://dotpane.com/checkout?_ptxn=txn_01abc' },
          },
        },
      ],
      [
        201,
        { data: { urls: { general: { overview: 'https://customer-portal.paddle.com/cpl_1' } } } },
      ],
      [200, { data: { id: 'sub_01x', status: 'canceled' } }],
    ]);
    const client = new PaddleClient(CONFIG, { fetch: f.fetch });
    expect(await client.customerFor('a+b@example.com')).toBe('ctm_01new');
    expect(
      await client.createTransaction({
        customerId: 'ctm_01new',
        priceId: 'pri_01month',
        userId: 'u1',
      }),
    ).toBe('txn_01abc');
    expect(await client.portalUrl('ctm_01new', ['sub_01x'])).toBe(
      'https://customer-portal.paddle.com/cpl_1',
    );
    await client.cancelNow('sub_01x');

    expect(f.seen.map((s) => `${s.method} ${s.url}`)).toEqual([
      'GET https://sandbox-api.paddle.com/customers?email=a%2Bb%40example.com',
      'POST https://sandbox-api.paddle.com/customers',
      'POST https://sandbox-api.paddle.com/transactions',
      'POST https://sandbox-api.paddle.com/customers/ctm_01new/portal-sessions',
      'POST https://sandbox-api.paddle.com/subscriptions/sub_01x/cancel',
    ]);
    for (const s of f.seen) {
      expect(s.headers['authorization']).toBe(`Bearer ${CONFIG.apiKey}`);
      expect(s.headers['paddle-version']).toBe('1');
    }
    expect(f.seen[1]?.body).toEqual({ email: 'a+b@example.com' });
    expect(f.seen[2]?.body).toEqual({
      items: [{ price_id: 'pri_01month', quantity: 1 }],
      customer_id: 'ctm_01new',
      custom_data: { user_id: 'u1' },
      collection_mode: 'automatic',
      checkout: { url: 'https://dotpane.com/checkout' },
    });
    expect(f.seen[3]?.body).toEqual({ subscription_ids: ['sub_01x'] });
    expect(f.seen[4]?.body).toEqual({ effective_from: 'immediately' });
  });

  it('TC-BIL-014 reuses an existing customer, including an archived one named in a 409', async () => {
    // Paddle's list items carry the customer's email (LR-36 compares it).
    const listed = fakeFetch([[200, { data: [{ id: 'ctm_01old', email: 'X@example.com' }] }]]);
    expect(
      await new PaddleClient(CONFIG, { fetch: listed.fetch }).customerFor('x@example.com'),
    ).toBe('ctm_01old');
    expect(listed.seen).toHaveLength(1);
    // LR-36: a list whose first customer has another email is not taken for this one.
    const other = fakeFetch([
      [
        200,
        {
          data: [
            { id: 'ctm_01someone', email: 'someone@example.com' },
            { id: 'ctm_01mine', email: 'mine@example.com' },
          ],
        },
      ],
    ]);
    expect(
      await new PaddleClient(CONFIG, { fetch: other.fetch }).customerFor('mine@example.com'),
    ).toBe('ctm_01mine');
    const none = fakeFetch([
      [200, { data: [{ id: 'ctm_01someone', email: 'someone@example.com' }] }],
      [201, { data: { id: 'ctm_01new' } }],
    ]);
    expect(
      await new PaddleClient(CONFIG, { fetch: none.fetch }).customerFor('mine@example.com'),
    ).toBe('ctm_01new');

    const archived = fakeFetch([
      [200, { data: [] }],
      [
        409,
        {
          error: {
            type: 'request_error',
            code: 'customer_already_exists',
            detail: 'Customer email conflicts with existing customer ID ctm_01archived.',
          },
        },
      ],
    ]);
    expect(
      await new PaddleClient(CONFIG, { fetch: archived.fetch }).customerFor('x@example.com'),
    ).toBe('ctm_01archived');
  });

  it('TC-BIL-014 errors carry Paddle’s code and status, never the key; production uses the live API', async () => {
    const f = fakeFetch([
      [400, { error: { code: 'transaction_default_checkout_url_not_set', detail: 'Set it' } }],
    ]);
    const client = new PaddleClient({ ...CONFIG, environment: 'production' }, { fetch: f.fetch });
    const error = await client
      .createTransaction({ customerId: 'ctm_1', priceId: 'pri_1', userId: 'u' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PaddleError);
    expect(error).toMatchObject({ status: 400, code: 'transaction_default_checkout_url_not_set' });
    expect(String(error)).not.toContain(CONFIG.apiKey);
    expect(f.seen[0]?.url).toBe('https://api.paddle.com/transactions');

    const down = new PaddleClient(CONFIG, { fetch: fakeFetch([]).fetch });
    await expect(down.portalUrl('ctm_1', [])).rejects.toMatchObject({ code: 'unreachable' });

    const odd = new PaddleClient(CONFIG, {
      fetch: fakeFetch([[201, { data: { urls: { general: { overview: 'http://evil.test' } } } }]])
        .fetch,
    });
    await expect(odd.portalUrl('ctm_1', [])).rejects.toMatchObject({ code: 'unexpected_response' });

    const gone = new PaddleClient(CONFIG, {
      fetch: fakeFetch([[400, { error: { code: 'subscription_locked_canceled' } }]]).fetch,
    });
    await expect(gone.cancelNow('sub_1')).resolves.toBeUndefined();
  });

  it('TC-BIL-014 changePrice replaces the item, prorates now, keeps the old price on a failed payment', async () => {
    const entity = {
      id: 'sub_01x',
      status: 'active',
      items: [{ price: { id: 'pri_01maxmonth' } }],
    };
    const f = fakeFetch([
      [200, { data: entity }],
      [400, { error: { code: 'subscription_update_when_past_due', detail: 'past due' } }],
      [200, { data: { id: 'not-a-subscription' } }],
    ]);
    const client = new PaddleClient(CONFIG, { fetch: f.fetch });
    expect(await client.changePrice('sub_01x', 'pri_01maxmonth')).toEqual(entity);
    expect(f.seen[0]).toMatchObject({
      method: 'PATCH',
      url: 'https://sandbox-api.paddle.com/subscriptions/sub_01x',
      body: {
        items: [{ price_id: 'pri_01maxmonth', quantity: 1 }],
        proration_billing_mode: 'prorated_immediately',
        on_payment_failure: 'prevent_change',
      },
    });
    expect(f.seen[0]?.headers['authorization']).toBe(`Bearer ${CONFIG.apiKey}`);
    await expect(client.changePrice('sub_01x', 'pri_01month')).rejects.toMatchObject({
      status: 400,
      code: 'subscription_update_when_past_due',
    });
    await expect(client.changePrice('sub_01x', 'pri_01month')).rejects.toMatchObject({
      code: 'unexpected_response',
    });
  });

  it('TC-BIL-022 customerSubscriptions lists the customer’s subscriptions, newest first (LR-36)', async () => {
    const f = fakeFetch([[200, { data: [{ id: 'sub_01a' }, { id: 'sub_01b' }] }]]);
    const client = new PaddleClient(CONFIG, { fetch: f.fetch });
    expect(await client.customerSubscriptions('ctm_01abc')).toEqual([
      { id: 'sub_01a' },
      { id: 'sub_01b' },
    ]);
    expect(f.seen.map((s) => `${s.method} ${s.url}`)).toEqual([
      'GET https://sandbox-api.paddle.com/subscriptions?customer_id=ctm_01abc&order_by=id[DESC]&per_page=50',
    ]);
    // A customer id that isn't one is never put in a URL; an answer without a list is refused.
    await expect(client.customerSubscriptions('ctm_01abc&status=active')).rejects.toMatchObject({
      code: 'bad_customer_id',
    });
    expect(f.seen).toHaveLength(1);
    const odd = new PaddleClient(CONFIG, { fetch: fakeFetch([[200, { data: {} }]]).fetch });
    await expect(odd.customerSubscriptions('ctm_01abc')).rejects.toMatchObject({
      code: 'unexpected_response',
    });
  });

  it('TC-BIL-014 checkoutOwner reads the user only from a transaction the api created (LR-17)', async () => {
    const user = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    const txn = (over: Record<string, unknown>) => ({
      data: [
        { origin: 'api', subscription_id: 'sub_01x', custom_data: { user_id: user }, ...over },
      ],
    });
    const f = fakeFetch([
      [200, txn({})],
      [200, txn({ origin: 'web' })],
      [200, txn({ subscription_id: 'sub_01other' })],
      [200, txn({ custom_data: { user_id: 'not-a-uuid' } })],
      [200, txn({ custom_data: null })],
      [200, { data: [] }],
    ]);
    const client = new PaddleClient(CONFIG, { fetch: f.fetch });
    expect(await client.checkoutOwner('sub_01x')).toBe(user);
    expect(f.seen[0]).toMatchObject({ method: 'GET' });
    const url = new URL(f.seen[0]?.url ?? '');
    expect(url.pathname).toBe('/transactions');
    expect(url.searchParams.get('subscription_id')).toBe('sub_01x');
    expect(url.searchParams.get('origin')).toBe('api');
    for (let i = 0; i < 5; i++) expect(await client.checkoutOwner('sub_01x')).toBeUndefined();
  });

  describe('answers Paddle shouldn’t give', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('a created customer without an id, or a 409 that names no customer, is an error', async () => {
      const noId = fakeFetch([
        [200, { data: [] }],
        [201, { data: { id: 'not-a-customer' } }],
      ]);
      await expect(
        new PaddleClient(CONFIG, { fetch: noId.fetch }).customerFor('x@example.com'),
      ).rejects.toMatchObject({ status: 502, code: 'unexpected_response' });

      const conflict = fakeFetch([
        [200, { data: [] }],
        [409, { error: { code: 'customer_already_exists', detail: 'It exists somewhere.' } }],
      ]);
      await expect(
        new PaddleClient(CONFIG, { fetch: conflict.fetch }).customerFor('x@example.com'),
      ).rejects.toMatchObject({ status: 409, code: 'customer_already_exists' });

      // A 409 without a detail at all, and a listing that isn't a list.
      const bare = fakeFetch([
        [200, { data: null }],
        [409, { error: { code: 'customer_already_exists' } }],
      ]);
      await expect(
        new PaddleClient(CONFIG, { fetch: bare.fetch }).customerFor('x@example.com'),
      ).rejects.toMatchObject({ code: 'customer_already_exists' });
      expect(bare.seen.map((s) => s.method)).toEqual(['GET', 'POST']);

      const down = fakeFetch([
        [200, { data: [] }],
        [500, { error: { code: 'internal_error' } }],
      ]);
      await expect(
        new PaddleClient(CONFIG, { fetch: down.fetch }).customerFor('x@example.com'),
      ).rejects.toMatchObject({ status: 500, code: 'internal_error' });
    });

    it('a transaction without an id is an error', async () => {
      const f = fakeFetch([[201, { data: { id: 'pri_01notatransaction' } }]]);
      await expect(
        new PaddleClient(CONFIG, { fetch: f.fetch }).createTransaction({
          customerId: 'ctm_1',
          priceId: 'pri_1',
          userId: 'u',
        }),
      ).rejects.toMatchObject({ status: 502, code: 'unexpected_response' });
    });

    it('an error body that isn’t JSON, or has no code, is status and `unknown`', async () => {
      const impl: typeof fetch = () =>
        Promise.resolve(new Response('<html>Bad gateway</html>', { status: 502 }));
      await expect(
        new PaddleClient(CONFIG, { fetch: impl }).portalUrl('ctm_1', []),
      ).rejects.toMatchObject({ status: 502, code: 'unknown' });
      const noCode = fakeFetch([[400, { error: { code: 42 } }]]);
      await expect(
        new PaddleClient(CONFIG, { fetch: noCode.fetch }).cancelNow('sub_1'),
      ).rejects.toMatchObject({ status: 400, code: 'unknown' });
    });

    it('cancelling fails on any error but “already cancelled”', async () => {
      const f = fakeFetch([[400, { error: { code: 'subscription_locked_pending_changes' } }]]);
      await expect(
        new PaddleClient(CONFIG, { fetch: f.fetch }).cancelNow('sub_1'),
      ).rejects.toMatchObject({ status: 400, code: 'subscription_locked_pending_changes' });
    });

    it('checkoutOwner is undefined when Paddle’s answer holds no list', async () => {
      const f = fakeFetch([[200, { data: { origin: 'api' } }]]);
      expect(
        await new PaddleClient(CONFIG, { fetch: f.fetch }).checkoutOwner('sub_01x'),
      ).toBeUndefined();
    });

    it('without a fetch given, the global fetch is used', async () => {
      const f = fakeFetch([[200, { data: [{ id: 'ctm_01global', email: 'g@example.com' }] }]]);
      vi.stubGlobal('fetch', f.fetch);
      expect(await new PaddleClient(CONFIG).customerFor('g@example.com')).toBe('ctm_01global');
      expect(f.seen[0]?.url).toBe('https://sandbox-api.paddle.com/customers?email=g%40example.com');
    });
  });
});
