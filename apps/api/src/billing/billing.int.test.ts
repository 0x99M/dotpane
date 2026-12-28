// Payments through Paddle (TEST-PLAN §3.25 BIL, OQ-83): checkout, webhooks, portal, account
// deletion. Paddle's API is the in-memory FakePaddle; webhooks are signed as Paddle signs them.
import {
  applySubscriptionUpdate,
  createRepositories,
  linkBillingCustomer,
  schema,
} from '@dotpane/db';
import { BillingResponseSchema, limitsForPlan } from '@dotpane/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  FakePaddle,
  PADDLE_TEST_PRICES,
  paddleSignature,
  paddleTestEnv,
  subscriptionEvent,
} from '../testing/fake-paddle.ts';
import { createTestApi, email, type TestApi } from '../testing/harness.ts';
import { BillingService } from './billing.service.ts';
import { PaddleError } from './paddle-client.ts';

const BILLING_ENV = paddleTestEnv();
const MONTHLY = PADDLE_TEST_PRICES.month;
const YEARLY = PADDLE_TEST_PRICES.year;
const MAX_MONTHLY = PADDLE_TEST_PRICES.maxMonth;
const MAX_YEARLY = PADDLE_TEST_PRICES.maxYear;
const SECRET = BILLING_ENV['PADDLE_WEBHOOK_SECRET'] ?? '';
const WEBHOOK = '/v1/billing/paddle/webhook';

let t: TestApi;
let paddle: FakePaddle;
beforeAll(async () => {
  paddle = new FakePaddle();
  t = await createTestApi({ env: BILLING_ENV, paddle });
});
afterAll(async () => {
  await t.close();
});

/** Delivers a webhook body the way Paddle does: no session, no CSRF headers, signed. */
function deliver(body: string, signature = paddleSignature(body, SECRET, t.clock.now())) {
  return t.request('POST', WEBHOOK, {
    raw: true,
    headers: { 'content-type': 'application/json', 'paddle-signature': signature },
    body,
  });
}

async function billingOf(cookie: string) {
  const res = await t.request('GET', '/v1/billing', { cookie });
  expect(res.statusCode).toBe(200);
  return BillingResponseSchema.parse(res.json());
}

async function subscribedUser(label: string) {
  const address = email(label);
  const s = await t.signIn(address);
  const res = await t.request('POST', '/v1/billing/checkout', {
    cookie: s.cookie,
    body: { plan: 'pro', period: 'month' },
  });
  expect(res.statusCode).toBe(200);
  const customerId = paddle.customers.get(address);
  if (customerId === undefined) throw new Error('no customer');
  return { ...s, address, customerId };
}

describe('webhook authentication (SEC-13 exception)', () => {
  it('TC-BIL-002 only a correctly signed delivery is accepted, without session or CSRF headers', async () => {
    const u = await subscribedUser('bil-002');
    const body = subscriptionEvent({
      occurredAt: t.clock.now(),
      customerId: u.customerId,
      status: 'active',
      priceId: MONTHLY,
      subscriptionId: 'sub_01bil002000000000000000000',
    });
    const now = t.clock.now();
    const bad: Record<string, string | undefined> = {
      missing: undefined,
      'wrong secret': paddleSignature(body, `${SECRET}x`, now),
      'other body': paddleSignature(body.replace('active', 'paused'), SECRET, now),
      'six minutes old': paddleSignature(body, SECRET, new Date(now.getTime() - 360_000)),
      garbage: 'ts=abc;h1=zz',
    };
    for (const [name, signature] of Object.entries(bad)) {
      const res = await t.request('POST', WEBHOOK, {
        raw: true,
        headers: {
          'content-type': 'application/json',
          ...(signature === undefined ? {} : { 'paddle-signature': signature }),
        },
        body,
      });
      expect(res.statusCode, name).toBe(403);
      expect(res.json(), name).toMatchObject({ code: 'FORBIDDEN' });
    }
    expect((await billingOf(u.cookie)).plan).toBe('none');

    const ok = await deliver(body);
    expect(ok.statusCode).toBe(200);
    expect((await billingOf(u.cookie)).plan).toBe('pro');
  });

  it('TC-BIL-002 the exception is the webhook route only: a lookalike path is still CSRF-checked', async () => {
    const body = '{}';
    const sig = paddleSignature(body, SECRET, t.clock.now());
    for (const url of [
      `${WEBHOOK}/`,
      `${WEBHOOK}?x=1`.replace('webhook', 'webhooks'),
      '/v1/billing/checkout',
    ]) {
      const res = await t.request('POST', url, {
        raw: true,
        headers: { 'content-type': 'application/json', 'paddle-signature': sig },
        body,
      });
      expect(res.statusCode, url).toBe(403);
      expect(res.json(), url).toMatchObject({ code: 'CSRF_REJECTED' });
    }
  });
});

describe('subscription state from webhooks', () => {
  it('TC-BIL-003 a subscription event updates what Billing shows', async () => {
    const u = await subscribedUser('bil-003');
    const now = t.clock.now();
    const endsAt = new Date(now.getTime() + 365 * 86_400_000);
    expect(
      (
        await deliver(
          subscriptionEvent({
            type: 'subscription.created',
            occurredAt: now,
            customerId: u.customerId,
            status: 'active',
            priceId: YEARLY,
            interval: 'year',
            endsAt,
            subscriptionId: 'sub_01bil003000000000000000000',
          }),
        )
      ).statusCode,
    ).toBe(200);
    expect(await billingOf(u.cookie)).toEqual({
      available: true,
      plan: 'pro',
      subscription: {
        status: 'active',
        plan: 'pro',
        period: 'year',
        currentPeriodEndsAt: endsAt.toISOString(),
        cancelsAt: null,
      },
    });

    // Cancelled from the portal: Pro until the period ends, then canceled.
    await deliver(
      subscriptionEvent({
        occurredAt: new Date(now.getTime() + 1000),
        customerId: u.customerId,
        status: 'active',
        priceId: YEARLY,
        interval: 'year',
        endsAt,
        cancelAt: endsAt,
        subscriptionId: 'sub_01bil003000000000000000000',
      }),
    );
    expect((await billingOf(u.cookie)).subscription?.cancelsAt).toBe(endsAt.toISOString());
    await deliver(
      subscriptionEvent({
        type: 'subscription.canceled',
        occurredAt: new Date(now.getTime() + 2000),
        customerId: u.customerId,
        status: 'canceled',
        priceId: YEARLY,
        interval: 'year',
        endsAt: null,
        subscriptionId: 'sub_01bil003000000000000000000',
      }),
    );
    const after = await billingOf(u.cookie);
    expect(after.plan).toBe('none');
    expect(after.subscription?.status).toBe('canceled');

    for (const [status, plan] of [
      ['past_due', 'pro'],
      ['trialing', 'pro'],
      ['paused', 'none'],
    ] as const) {
      const v = await subscribedUser(`bil-003-${status}`);
      await deliver(
        subscriptionEvent({
          occurredAt: t.clock.now(),
          customerId: v.customerId,
          status,
          priceId: MONTHLY,
          subscriptionId: `sub_01bil003${status.replace('_', '')}0000000000000`.slice(0, 30),
        }),
      );
      const b = await billingOf(v.cookie);
      expect(b.plan, status).toBe(plan);
      expect(b.subscription?.status).toBe(status);
      expect(b.subscription?.period).toBe('month');
    }
  });

  it('TC-BIL-004 an older event arriving late changes nothing; a repeated one is harmless', async () => {
    const u = await subscribedUser('bil-004');
    const now = t.clock.now();
    const newer = subscriptionEvent({
      eventId: 'evt_new',
      occurredAt: new Date(now.getTime() + 5000),
      customerId: u.customerId,
      status: 'past_due',
      priceId: MONTHLY,
      subscriptionId: 'sub_01bil004000000000000000000',
    });
    const older = subscriptionEvent({
      eventId: 'evt_old',
      occurredAt: now,
      customerId: u.customerId,
      status: 'active',
      priceId: MONTHLY,
      subscriptionId: 'sub_01bil004000000000000000000',
    });
    expect((await deliver(newer)).statusCode).toBe(200);
    expect((await deliver(older)).statusCode).toBe(200);
    expect((await billingOf(u.cookie)).subscription?.status).toBe('past_due');
    expect((await deliver(newer)).statusCode).toBe(200);
    expect((await billingOf(u.cookie)).subscription?.status).toBe('past_due');

    // The old subscription ends; a new one replaces it; the old one's cancellation, delivered
    // again late, doesn't undo the new one.
    const oldEnds = subscriptionEvent({
      type: 'subscription.canceled',
      occurredAt: new Date(now.getTime() + 9000),
      customerId: u.customerId,
      status: 'canceled',
      priceId: MONTHLY,
      subscriptionId: 'sub_01bil004000000000000000000',
    });
    await deliver(oldEnds);
    expect((await billingOf(u.cookie)).plan).toBe('none');
    await deliver(
      subscriptionEvent({
        occurredAt: new Date(now.getTime() + 10_000),
        customerId: u.customerId,
        status: 'active',
        priceId: MONTHLY,
        subscriptionId: 'sub_01bil004new0000000000000000',
      }),
    );
    expect((await deliver(oldEnds.replace('evt_', 'evt_again_'))).statusCode).toBe(200);
    const b = await billingOf(u.cookie);
    expect(b.plan).toBe('pro');
    expect(b.subscription?.status).toBe('active');
  });

  it('TC-BIL-019 a second live subscription for the same customer neither replaces the plan nor ends it (LR-18)', async () => {
    const u = await subscribedUser('bil-019');
    const now = t.clock.now();
    const own = 'sub_01bil019own000000000000000';
    const second = 'sub_01bil019second00000000000';
    await deliver(
      subscriptionEvent({
        occurredAt: now,
        customerId: u.customerId,
        status: 'active',
        priceId: MAX_YEARLY,
        interval: 'year',
        subscriptionId: own,
      }),
    );
    expect((await billingOf(u.cookie)).plan).toBe('max');
    // Someone pays Pro with the user's email: Paddle attaches it to the same customer.
    for (const [status, type, at] of [
      ['active', 'subscription.created', 1000],
      ['canceled', 'subscription.canceled', 2000],
    ] as const) {
      const res = await deliver(
        subscriptionEvent({
          type,
          occurredAt: new Date(now.getTime() + at),
          customerId: u.customerId,
          status,
          priceId: MONTHLY,
          subscriptionId: second,
        }),
      );
      expect(res.statusCode).toBe(200);
      const b = await billingOf(u.cookie);
      expect(b.plan, status).toBe('max');
      expect(b.subscription?.status, status).toBe('active');
    }
    expect(t.logs.text()).toContain('second_subscription');
    // The user's own subscription still applies.
    await deliver(
      subscriptionEvent({
        occurredAt: new Date(now.getTime() + 3000),
        customerId: u.customerId,
        status: 'past_due',
        priceId: MAX_YEARLY,
        interval: 'year',
        subscriptionId: own,
      }),
    );
    expect((await billingOf(u.cookie)).subscription?.status).toBe('past_due');
  });

  it('TC-BIL-020 a checkout paid under another email still grants the plan, from the api’s own transaction only (LR-17)', async () => {
    const u = await subscribedUser('bil-020');
    const userId = u.userId;
    const newCustomer = 'ctm_01bil020receipts0000000000';
    const paid = 'sub_01bil020paid000000000000000';
    // A form opened with the public token, claiming the user in its custom data: not credited.
    const forged = subscriptionEvent({
      occurredAt: t.clock.now(),
      customerId: 'ctm_01bil020stranger000000000',
      status: 'active',
      priceId: MONTHLY,
      subscriptionId: 'sub_01bil020forged0000000000000',
    }).replace('"custom_data":null', `"custom_data":{"user_id":"${userId}"}`);
    expect((await deliver(forged)).statusCode).toBe(200);
    expect((await billingOf(u.cookie)).plan).toBe('none');
    expect(t.logs.text()).toContain('unknown_customer');

    // The api's checkout, paid after the buyer typed another email into Paddle's form.
    paddle.checkoutOwners.set(paid, userId);
    const res = await deliver(
      subscriptionEvent({
        type: 'subscription.created',
        occurredAt: t.clock.now(),
        customerId: newCustomer,
        status: 'active',
        priceId: MONTHLY,
        subscriptionId: paid,
      }),
    );
    expect(res.statusCode).toBe(200);
    const b = await billingOf(u.cookie);
    expect(b.plan).toBe('pro');
    expect(b.subscription?.status).toBe('active');
    // Later events find the user by the new customer; the portal opens for it.
    await deliver(
      subscriptionEvent({
        occurredAt: new Date(t.clock.now().getTime() + 1000),
        customerId: newCustomer,
        status: 'past_due',
        priceId: MONTHLY,
        subscriptionId: paid,
      }),
    );
    expect((await billingOf(u.cookie)).subscription?.status).toBe('past_due');
    const portal = await t.request('POST', '/v1/billing/portal', { cookie: u.cookie });
    expect(portal.statusCode).toBe(200);
    expect(paddle.portals.at(-1)?.customerId).toBe(newCustomer);

    // A user who already has a live subscription is never moved to another customer.
    const other = 'sub_01bil020other00000000000000';
    paddle.checkoutOwners.set(other, userId);
    await deliver(
      subscriptionEvent({
        occurredAt: new Date(t.clock.now().getTime() + 2000),
        customerId: 'ctm_01bil020third0000000000000',
        status: 'active',
        priceId: MAX_MONTHLY,
        subscriptionId: other,
      }),
    );
    expect((await billingOf(u.cookie)).subscription?.status).toBe('past_due');
    expect(t.logs.text()).toContain('second_subscription');
  });

  it('TC-BIL-005 unknown customers and other event types are acknowledged and ignored; malformed events are 400', async () => {
    const unknown = subscriptionEvent({
      occurredAt: t.clock.now(),
      customerId: 'ctm_01nobody00000000000000000',
      status: 'active',
      priceId: MONTHLY,
    });
    expect((await deliver(unknown)).statusCode).toBe(200);
    const other = JSON.stringify({
      event_id: 'evt_txn',
      event_type: 'transaction.completed',
      occurred_at: t.clock.now().toISOString(),
      data: { id: 'txn_01x' },
    });
    expect((await deliver(other)).statusCode).toBe(200);
    for (const body of [
      'not json',
      '{"event_type":"subscription.updated"}',
      JSON.stringify({
        event_id: 'e',
        event_type: 'subscription.updated',
        occurred_at: t.clock.now().toISOString(),
        data: { id: 'nope' },
      }),
    ]) {
      const res = await deliver(body);
      expect(res.statusCode, body).toBe(400);
      expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    expect(t.logs.text()).toContain('unknown_customer');
  });

  it('TC-BIL-005 a subscription that lists no price and isn’t stored is another product’s: ignored', async () => {
    const u = await subscribedUser('bil-005-noitem');
    const body = JSON.parse(
      subscriptionEvent({
        occurredAt: t.clock.now(),
        customerId: u.customerId,
        status: 'active',
        priceId: MONTHLY,
        subscriptionId: 'sub_01bil005noitem0000000000000',
      }),
    ) as { data: Record<string, unknown> };
    for (const items of [[], [{ price: null }]]) {
      const res = await deliver(JSON.stringify({ ...body, data: { ...body.data, items } }));
      expect(res.statusCode).toBe(200);
    }
    expect(await billingOf(u.cookie)).toMatchObject({ plan: 'none', subscription: null });
  });
});

describe('refunds and chargebacks (LR-19)', () => {
  function adjustment(over: Record<string, unknown>, type = 'adjustment.updated') {
    return JSON.stringify({
      event_id: `evt_adj_${String(Math.random()).slice(2, 10)}`,
      event_type: type,
      occurred_at: t.clock.now().toISOString(),
      data: {
        id: 'adj_01bil021000000000000000000',
        action: 'refund',
        type: 'full',
        status: 'approved',
        transaction_id: 'txn_01bil021000000000000000000',
        subscription_id: 'sub_01bil021000000000000000000',
        customer_id: 'ctm_01x',
        items: [{ item_id: 'txnitm_01x', type: 'full', amount: '900' }],
        ...over,
      },
    });
  }

  it('TC-BIL-021 a full refund or a chargeback cancels the subscription it paid for; nothing else does', async () => {
    const u = await subscribedUser('bil-021');
    const sub = 'sub_01bil021000000000000000000';
    await deliver(
      subscriptionEvent({
        occurredAt: t.clock.now(),
        customerId: u.customerId,
        status: 'active',
        priceId: MONTHLY,
        subscriptionId: sub,
      }),
    );
    const before = paddle.cancelled.length;
    // Nothing that leaves the payment with Dotpane ends anything.
    for (const over of [
      { status: 'pending_approval' },
      { status: 'rejected' },
      { type: 'partial', items: [{ item_id: 'txnitm_01x', type: 'partial', amount: '100' }] },
      { type: null, items: [{ item_id: 'txnitm_01x', type: 'partial', amount: '100' }] },
      { action: 'credit' },
      { action: 'chargeback_warning' },
      { type: 'partial', items: null },
      { subscription_id: 'sub_01someoneelse0000000000000' },
      { subscription_id: null },
    ]) {
      const res = await deliver(adjustment(over, 'adjustment.created'));
      expect(res.statusCode, JSON.stringify(over)).toBe(200);
    }
    expect(paddle.cancelled.length).toBe(before);

    // A refund approved later (adjustment.updated), Paddle's default `partial` type with the one
    // item whole, and a chargeback: each cancels at Paddle at once.
    for (const over of [
      {},
      {
        type: 'partial',
        items: [
          { item_id: 'txnitm_01x', type: 'full' },
          { item_id: 't', type: 'tax' },
        ],
      },
      { action: 'chargeback', type: null, items: null },
    ]) {
      expect((await deliver(adjustment(over))).statusCode).toBe(200);
      expect(paddle.cancelled.at(-1)).toBe(sub);
    }
    expect(paddle.cancelled.length).toBe(before + 3);
    expect(t.logs.text()).toContain('"outcome":"cancelled"');

    // Paddle failing is a 503, so Paddle delivers the refund again.
    paddle.failNext = 'internal_error';
    expect((await deliver(adjustment({}))).statusCode).toBe(503);

    const malformed = await deliver(adjustment({ id: 'nope' }));
    expect(malformed.statusCode).toBe(400);
  });
});

describe('checkout', () => {
  it('TC-BIL-006 checkout links one Paddle customer to the user and opens the site checkout for a transaction', async () => {
    const address = email('bil-006');
    const s = await t.signIn(address);
    const before = paddle.customerLookups;
    const month = await t.request('POST', '/v1/billing/checkout', {
      cookie: s.cookie,
      body: { plan: 'pro', period: 'month' },
    });
    expect(month.statusCode).toBe(200);
    const year = await t.request('POST', '/v1/billing/checkout', {
      cookie: s.cookie,
      body: { plan: 'pro', period: 'year' },
    });
    expect(year.statusCode).toBe(200);
    expect(paddle.customerLookups - before).toBe(1);

    const [first, second] = paddle.transactions.slice(-2);
    expect(first).toMatchObject({ priceId: MONTHLY, userId: s.userId });
    expect(second).toMatchObject({ priceId: YEARLY, userId: s.userId });
    expect(first?.customerId).toBe(paddle.customers.get(address));
    expect(month.json()).toEqual({
      url: `https://dotpane.com/checkout?txn=${first?.id ?? ''}&plan=pro`,
    });

    for (const body of [{}, { period: 'week' }, { period: 'month', priceId: MONTHLY }]) {
      const res = await t.request('POST', '/v1/billing/checkout', { cookie: s.cookie, body });
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
  });

  it('TC-BIL-006 a subscriber gets 409 ALREADY_SUBSCRIBED; after cancelling they can subscribe again', async () => {
    const u = await subscribedUser('bil-006b');
    await deliver(
      subscriptionEvent({
        occurredAt: t.clock.now(),
        customerId: u.customerId,
        status: 'active',
        priceId: MONTHLY,
        subscriptionId: 'sub_01bil006b00000000000000000',
      }),
    );
    const again = await t.request('POST', '/v1/billing/checkout', {
      cookie: u.cookie,
      body: { plan: 'pro', period: 'year' },
    });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: 'ALREADY_SUBSCRIBED' });

    await deliver(
      subscriptionEvent({
        occurredAt: new Date(t.clock.now().getTime() + 1000),
        customerId: u.customerId,
        status: 'canceled',
        priceId: MONTHLY,
        subscriptionId: 'sub_01bil006b00000000000000000',
      }),
    );
    const resub = await t.request('POST', '/v1/billing/checkout', {
      cookie: u.cookie,
      body: { plan: 'pro', period: 'year' },
    });
    expect(resub.statusCode).toBe(200);
  });

  it('TC-BIL-009 a Paddle failure is 503 BILLING_UNAVAILABLE and the log names only Paddle’s code', async () => {
    const s = await t.signIn(email('bil-009'));
    paddle.failNext = 'transaction_default_checkout_url_not_set';
    const res = await t.request('POST', '/v1/billing/checkout', {
      cookie: s.cookie,
      body: { plan: 'pro', period: 'month' },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: 'BILLING_UNAVAILABLE' });
    const logs = t.logs.text();
    expect(logs).toContain('transaction_default_checkout_url_not_set');
    expect(logs).not.toContain(BILLING_ENV['PADDLE_API_KEY']);
    expect(logs).not.toContain(SECRET);
  });

  it('TC-BIL-010 checkout and portal sessions are rate limited per user', async () => {
    const s = await t.signIn(email('bil-010'));
    const codes: number[] = [];
    for (let i = 0; i < 21; i++)
      codes.push(
        (
          await t.request('POST', '/v1/billing/checkout', {
            cookie: s.cookie,
            body: { plan: 'pro', period: 'month' },
          })
        ).statusCode,
      );
    expect(codes.slice(0, 20).every((c) => c === 200)).toBe(true);
    expect(codes[20]).toBe(429);
    const portal = await t.request('POST', '/v1/billing/portal', { cookie: s.cookie });
    expect(portal.statusCode).toBe(429);
  });

  it('a fault that isn’t Paddle’s answer is a 500, not BILLING_UNAVAILABLE, and starts no checkout', async () => {
    const s = await t.signIn(email('bil-009b'));
    const before = paddle.transactions.length;
    const spy = vi
      .spyOn(paddle, 'createTransaction')
      .mockRejectedValueOnce(new TypeError('cannot read properties of undefined'));
    try {
      const res = await t.request('POST', '/v1/billing/checkout', {
        cookie: s.cookie,
        body: { plan: 'pro', period: 'month' },
      });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toMatchObject({ code: 'INTERNAL' });
    } finally {
      spy.mockRestore();
    }
    expect(paddle.transactions.length).toBe(before);
  });
});

describe('portal and isolation', () => {
  it('TC-BIL-008 the portal opens for the user’s own customer and subscription; 404 before any checkout', async () => {
    const none = await t.signIn(email('bil-008-none'));
    const missing = await t.request('POST', '/v1/billing/portal', { cookie: none.cookie });
    expect(missing.statusCode).toBe(404);

    const u = await subscribedUser('bil-008');
    await deliver(
      subscriptionEvent({
        occurredAt: t.clock.now(),
        customerId: u.customerId,
        status: 'active',
        priceId: MONTHLY,
        subscriptionId: 'sub_01bil008000000000000000000',
      }),
    );
    const res = await t.request('POST', '/v1/billing/portal', { cookie: u.cookie });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ url: string }>().url).toMatch(/^https:\/\/customer-portal\.paddle\.com\//);
    expect(paddle.portals.at(-1)).toEqual({
      customerId: u.customerId,
      subscriptionIds: ['sub_01bil008000000000000000000'],
    });
  });

  it('TC-BIL-012 one user’s subscription never shows on another account', async () => {
    const a = await subscribedUser('bil-012-a');
    const b = await t.signIn(email('bil-012-b'));
    await deliver(
      subscriptionEvent({
        occurredAt: t.clock.now(),
        customerId: a.customerId,
        status: 'active',
        priceId: MONTHLY,
        subscriptionId: 'sub_01bil012000000000000000000',
      }),
    );
    expect((await billingOf(a.cookie)).plan).toBe('pro');
    expect(await billingOf(b.cookie)).toEqual({
      available: true,
      plan: 'none',
      subscription: null,
    });
  });

  it('TC-BIL-008 before the first payment the portal opens for the customer alone', async () => {
    const u = await subscribedUser('bil-008-nosub');
    const res = await t.request('POST', '/v1/billing/portal', { cookie: u.cookie });
    expect(res.statusCode).toBe(200);
    expect(paddle.portals.at(-1)).toEqual({ customerId: u.customerId, subscriptionIds: [] });
  });
});

describe('account deletion', () => {
  it('TC-BIL-011 deleting an account cancels its live subscription first; if that fails the account is kept', async () => {
    const u = await subscribedUser('bil-011');
    await deliver(
      subscriptionEvent({
        occurredAt: t.clock.now(),
        customerId: u.customerId,
        status: 'active',
        priceId: MONTHLY,
        subscriptionId: 'sub_01bil011000000000000000000',
      }),
    );
    paddle.failNext = 'internal_error';
    const failed = await t.request('DELETE', '/v1/me', {
      cookie: u.cookie,
      body: { confirm: u.address },
    });
    expect(failed.statusCode).toBe(503);
    expect(failed.json()).toMatchObject({ code: 'BILLING_UNAVAILABLE' });
    expect((await t.request('GET', '/v1/me', { cookie: u.cookie })).statusCode).toBe(200);
    expect(paddle.cancelled).not.toContain('sub_01bil011000000000000000000');

    const ok = await t.request('DELETE', '/v1/me', {
      cookie: u.cookie,
      body: { confirm: u.address },
    });
    expect(ok.statusCode).toBe(204);
    expect(paddle.cancelled).toContain('sub_01bil011000000000000000000');
  });

  it('a cancel that fails for a reason other than Paddle’s answer keeps the account too', async () => {
    const u = await subscribedUser('bil-011b');
    const sub = 'sub_01bil011b00000000000000000';
    await deliver(
      subscriptionEvent({
        occurredAt: t.clock.now(),
        customerId: u.customerId,
        status: 'active',
        priceId: MONTHLY,
        subscriptionId: sub,
      }),
    );
    const spy = vi.spyOn(paddle, 'cancelNow').mockRejectedValueOnce(new Error('socket hang up'));
    try {
      const failed = await t.request('DELETE', '/v1/me', {
        cookie: u.cookie,
        body: { confirm: u.address },
      });
      expect(failed.statusCode).toBe(503);
      expect(failed.json()).toMatchObject({ code: 'BILLING_UNAVAILABLE' });
    } finally {
      spy.mockRestore();
    }
    expect((await t.request('GET', '/v1/me', { cookie: u.cookie })).statusCode).toBe(200);
    expect(paddle.cancelled).not.toContain(sub);
    expect(
      t.logs.entries().some((e) => e['msg'] === 'cancel failed' && e['code'] === 'error'),
    ).toBe(true);
    expect(t.logs.text()).not.toContain('socket hang up');
  });

  it('an account that is gone counts as Free, whatever was granted to its address', async () => {
    const s = await t.signIn(email('bil-gone'), { plan: 'max' });
    const user = await createRepositories(t.database.db).users.get(s.userId);
    if (user === undefined) throw new Error('no user');
    const billing = t.api.app.get(BillingService);
    expect(await billing.plan(user)).toBe('max');
    await t.database.pool.query('delete from users where id = $1', [s.userId]);
    expect(await billing.plan(user)).toBe('free');
  });
});

describe('payments not configured', () => {
  it('TC-BIL-007 without PADDLE_* the app offers nothing to buy and every billing action is 503', async () => {
    const plain = await createTestApi();
    try {
      const address = email('bil-007');
      const s = await plain.signIn(address);
      const status = await plain.request('GET', '/v1/billing', { cookie: s.cookie });
      expect(status.json()).toEqual({ available: false, plan: 'none', subscription: null });
      for (const url of ['/v1/billing/checkout', '/v1/billing/portal']) {
        const res = await plain.request('POST', url, {
          cookie: s.cookie,
          body: url.endsWith('checkout') ? { plan: 'pro', period: 'month' } : {},
        });
        expect(res.statusCode, url).toBe(503);
        expect(res.json()).toMatchObject({ code: 'BILLING_UNAVAILABLE' });
      }
      const hook = await plain.request('POST', WEBHOOK, {
        raw: true,
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(hook.statusCode).toBe(503);
      // Account deletion is unaffected when there is no subscription.
      const del = await plain.request('DELETE', '/v1/me', {
        cookie: s.cookie,
        body: { confirm: address },
      });
      expect(del.statusCode).toBe(204);
    } finally {
      await plain.close();
    }
  });

  it('payments switched off after someone subscribed: Billing still shows the plan, and deleting the account waits for a manual cancel', async () => {
    const plain = await createTestApi();
    try {
      const address = email('bil-off');
      const s = await plain.signIn(address, { plan: 'free' });
      const customerId = 'ctm_01billingoff00000000000000';
      await linkBillingCustomer(plain.database.db, s.userId, customerId);
      expect(
        await applySubscriptionUpdate(plain.database.db, {
          paddleCustomerId: customerId,
          subscriptionId: 'sub_01billingoff00000000000000',
          status: 'active',
          priceId: MONTHLY,
          period: 'month',
          currentPeriodEndsAt: null,
          cancelsAt: null,
          occurredAt: plain.clock.now(),
        }),
      ).toBe('applied');
      const status = await plain.request('GET', '/v1/billing', { cookie: s.cookie });
      // Without the configuration no price is known: a live subscription counts as Pro.
      expect(status.json()).toEqual({
        available: false,
        plan: 'pro',
        subscription: {
          status: 'active',
          plan: null,
          period: 'month',
          currentPeriodEndsAt: null,
          cancelsAt: null,
        },
      });
      const me = await plain.request('GET', '/v1/me', { cookie: s.cookie });
      expect(me.json()).toMatchObject({ plan: 'pro' });

      const del = await plain.request('DELETE', '/v1/me', {
        cookie: s.cookie,
        body: { confirm: address },
      });
      expect(del.statusCode).toBe(503);
      expect(del.json()).toMatchObject({
        code: 'BILLING_UNAVAILABLE',
        detail: expect.stringContaining('support@dotpane.com') as unknown,
      });
      expect((await plain.request('GET', '/v1/me', { cookie: s.cookie })).statusCode).toBe(200);
    } finally {
      await plain.close();
    }
  });
});

describe('Max (FR-12.6, OQ-87)', () => {
  /** A user whose live subscription is `priceId`, known to FakePaddle for plan changes. */
  async function onPlan(
    label: string,
    priceId: string,
    over: { status?: string; cancelAt?: Date } = {},
  ) {
    const u = await subscribedUser(label);
    const subscriptionId = `sub_01${label.replace(/[^a-z0-9]/g, '')}`.padEnd(30, '0').slice(0, 30);
    const endsAt = new Date(t.clock.now().getTime() + 30 * 86_400_000);
    paddle.subscriptions.set(subscriptionId, { customerId: u.customerId, endsAt });
    const yearly = priceId === YEARLY || priceId === MAX_YEARLY;
    expect(
      (
        await deliver(
          subscriptionEvent({
            occurredAt: t.clock.now(),
            customerId: u.customerId,
            status: over.status ?? 'active',
            priceId,
            interval: yearly ? 'year' : 'month',
            endsAt,
            cancelAt: over.cancelAt ?? null,
            subscriptionId,
          }),
        )
      ).statusCode,
    ).toBe(200);
    return { ...u, subscriptionId, endsAt };
  }
  const changePlan = (cookie: string, plan: string) =>
    t.request('POST', '/v1/billing/plan', { cookie, body: { plan } });

  it('TC-BIL-016 Max checks out at the Max price; Billing names the plan from the price', async () => {
    const s = await t.signIn(email('bil-016'));
    const res = await t.request('POST', '/v1/billing/checkout', {
      cookie: s.cookie,
      body: { plan: 'max', period: 'year' },
    });
    expect(res.statusCode).toBe(200);
    expect(paddle.transactions.at(-1)).toMatchObject({ priceId: MAX_YEARLY, userId: s.userId });
    expect(res.json<{ url: string }>().url).toMatch(/\?txn=txn_\d+&plan=max$/);
    const bad = await t.request('POST', '/v1/billing/checkout', {
      cookie: s.cookie,
      body: { plan: 'gold', period: 'year' },
    });
    expect(bad.statusCode).toBe(400);

    const max = await onPlan('bil-016-max', MAX_YEARLY);
    expect(await billingOf(max.cookie)).toMatchObject({
      plan: 'max',
      subscription: { status: 'active', plan: 'max', period: 'year' },
    });
    // A stored subscription that moves to a price this api doesn't name (an old one) counts as
    // Pro. A new subscription at such a price isn't Dotpane's (TC-BIL-018).
    const odd = await onPlan('bil-016-odd', MONTHLY);
    expect(
      (
        await deliver(
          subscriptionEvent({
            occurredAt: new Date(t.clock.now().getTime() + 1000),
            customerId: odd.customerId,
            status: 'active',
            priceId: 'pri_01someoldprice000000000000',
            subscriptionId: odd.subscriptionId,
          }),
        )
      ).statusCode,
    ).toBe(200);
    expect(await billingOf(odd.cookie)).toMatchObject({
      plan: 'pro',
      subscription: { plan: null, period: 'month' },
    });
  });

  it('TC-BIL-018 a subscription to another product in the same Paddle account changes nothing', async () => {
    const other = 'pri_01otherproduct0000000000000';
    // A Dotpane subscriber also subscribes to another product with the same Paddle customer.
    const u = await onPlan('bil-018', MAX_MONTHLY);
    for (const [status, at] of [
      ['active', 1000],
      ['canceled', 2000],
    ] as const) {
      const res = await deliver(
        subscriptionEvent({
          occurredAt: new Date(t.clock.now().getTime() + at),
          customerId: u.customerId,
          status,
          priceId: other,
          subscriptionId: 'sub_01otherproduct000000000000',
        }),
      );
      expect(res.statusCode).toBe(200);
    }
    expect(await billingOf(u.cookie)).toMatchObject({
      plan: 'max',
      subscription: { plan: 'max', status: 'active' },
    });
    const [row] = await t.database.db
      .select({ id: schema.billing.subscriptionId })
      .from(schema.billing)
      .where(eq(schema.billing.paddleCustomerId, u.customerId));
    expect(row?.id).toBe(u.subscriptionId);

    // Someone who only checked out (a Paddle customer, no Dotpane subscription) and subscribes to
    // the other product has no Dotpane subscription.
    const free = await subscribedUser('bil-018-free');
    await deliver(
      subscriptionEvent({
        occurredAt: t.clock.now(),
        customerId: free.customerId,
        status: 'active',
        priceId: other,
        subscriptionId: 'sub_01otherproduct111111111111',
      }),
    );
    expect(await billingOf(free.cookie)).toMatchObject({ plan: 'none', subscription: null });
    expect(t.logs.text()).toContain('other_product');
  });

  it('TC-BIL-017 Pro switches to Max at the same period, prorated now, and Billing shows it at once', async () => {
    const u = await onPlan('bil-017', MONTHLY);
    paddle.now = new Date(t.clock.now().getTime() + 5000);
    const res = await changePlan(u.cookie, 'max');
    expect(res.statusCode, res.body).toBe(200);
    expect(paddle.priceChanges.at(-1)).toEqual({
      subscriptionId: u.subscriptionId,
      priceId: MAX_MONTHLY,
    });
    expect(BillingResponseSchema.parse(res.json())).toMatchObject({
      plan: 'max',
      subscription: { plan: 'max', period: 'month', status: 'active' },
    });
    expect((await billingOf(u.cookie)).plan).toBe('max');
    // A webhook from before the switch arrives late: it changes nothing.
    await deliver(
      subscriptionEvent({
        occurredAt: new Date(paddle.now.getTime() - 1000),
        customerId: u.customerId,
        status: 'active',
        priceId: MONTHLY,
        subscriptionId: u.subscriptionId,
        endsAt: u.endsAt,
      }),
    );
    expect((await billingOf(u.cookie)).plan).toBe('max');
    // And back to Pro.
    paddle.now = new Date(paddle.now.getTime() + 5000);
    const back = await changePlan(u.cookie, 'pro');
    expect(back.statusCode).toBe(200);
    expect(paddle.priceChanges.at(-1)?.priceId).toBe(MONTHLY);
    expect((await billingOf(u.cookie)).plan).toBe('pro');
  });

  it('TC-BIL-017 a switch is refused when it can’t apply, and Paddle’s refusal changes nothing', async () => {
    const none = await t.signIn(email('bil-017-none'));
    const missing = await changePlan(none.cookie, 'max');
    expect([missing.statusCode, missing.json<{ code: string }>().code]).toEqual([404, 'NOT_FOUND']);

    const refused = async (cookie: string) => {
      const before = paddle.priceChanges.length;
      const res = await changePlan(cookie, 'max');
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json<{ code: string }>().code).toBe('PLAN_CHANGE_UNAVAILABLE');
      expect(paddle.priceChanges.length).toBe(before);
    };
    await refused((await onPlan('bil-017-same', MAX_MONTHLY)).cookie);
    await refused((await onPlan('bil-017-due', MONTHLY, { status: 'past_due' })).cookie);
    const ending = await onPlan('bil-017-end', MONTHLY, {
      cancelAt: new Date(t.clock.now().getTime() + 86_400_000),
    });
    await refused(ending.cookie);

    const declined = await onPlan('bil-017-decl', MONTHLY);
    paddle.failNext = 'subscription_payment_declined';
    const res = await changePlan(declined.cookie, 'max');
    expect([res.statusCode, res.json<{ code: string }>().code]).toEqual([
      409,
      'PLAN_CHANGE_UNAVAILABLE',
    ]);
    expect((await billingOf(declined.cookie)).plan).toBe('pro');
    expect(t.logs.text()).toContain('subscription_payment_declined');

    // Paddle answers with something unexpected: nothing is stored until the webhook says so.
    const odd = await onPlan('bil-017-odd', MONTHLY);
    paddle.subscriptions.delete(odd.subscriptionId);
    expect((await changePlan(odd.cookie, 'max')).statusCode).toBe(200);
    expect((await billingOf(odd.cookie)).plan).toBe('pro');
    expect((await changePlan(odd.cookie, 'gold')).statusCode).toBe(400);
  });

  it('TC-GL-018 Max panes are added on Max only, and a copy keeps running after Max ends', async () => {
    const entry = async (cookie: string, slug: string) =>
      (await t.request('GET', `/v1/gallery/${slug}`, { cookie })).json<{
        plan: string;
        extends: string | null;
        extendedBy: string[];
        available: boolean;
      }>();
    const pro = await onPlan('gl-018-pro', MONTHLY);
    expect(await entry(pro.cookie, 'clock-max')).toMatchObject({
      plan: 'max',
      extends: 'clock',
      available: false,
    });
    expect(await entry(pro.cookie, 'clock')).toMatchObject({
      plan: 'pro',
      extends: null,
      extendedBy: ['clock-max'],
      available: true,
    });
    const list = (await t.request('GET', '/v1/gallery', { cookie: pro.cookie })).json<
      { slug: string; plan: string; available: boolean }[]
    >();
    expect(list.filter((e) => !e.available).every((e) => e.plan === 'max')).toBe(true);
    expect(list.find((e) => e.slug === 'clock-max')?.available).toBe(false);
    const refused = await t.request('POST', '/v1/gallery/clock-max/use', {
      cookie: pro.cookie,
      body: { name: 'World clocks', canvasId: null },
    });
    expect([refused.statusCode, refused.json<{ code: string }>().code]).toEqual([403, 'FORBIDDEN']);
    expect((await t.request('GET', '/v1/panes', { cookie: pro.cookie })).json()).toEqual([]);

    const max = await onPlan('gl-018-max', MAX_MONTHLY);
    expect((await entry(max.cookie, 'clock-max')).available).toBe(true);
    const used = await t.request('POST', '/v1/gallery/clock-max/use', {
      cookie: max.cookie,
      body: { name: 'World clocks', canvasId: null },
    });
    expect(used.statusCode).toBe(201);
    const paneId = used.json<{ paneId: string }>().paneId;

    // Back to Pro: the copy stays in My panes (locked), and the Max pane can't be added again.
    paddle.now = new Date(t.clock.now().getTime() + 5000);
    expect((await changePlan(max.cookie, 'pro')).statusCode).toBe(200);
    expect((await t.request('GET', '/v1/panes', { cookie: max.cookie })).json()).toEqual([
      expect.objectContaining({ id: paneId, gallerySlug: 'clock-max', locked: true }),
    ]);
    expect((await entry(max.cookie, 'clock-max')).available).toBe(false);
    expect(
      (
        await t.request('POST', '/v1/gallery/clock-max/use', {
          cookie: max.cookie,
          body: { name: 'Again', canvasId: null },
        })
      ).statusCode,
    ).toBe(403);
  });

  // --- MCP (FR-14, SEC-21…23) -------------------------------------------------------------
  const newToken = async (cookie: string, scope: 'read' | 'build' = 'build', name = 'Agent') =>
    t.request('POST', '/v1/tokens', { cookie, body: { name, scope, expiresInDays: 30 } });
  const mcp = (
    token: string | null,
    body: unknown,
    over: { headers?: Record<string, string>; cookie?: string; remoteAddress?: string } = {},
  ) =>
    t.request('POST', '/v1/mcp', {
      raw: true,
      ...(over.cookie === undefined ? {} : { cookie: over.cookie }),
      ...(over.remoteAddress === undefined ? {} : { remoteAddress: over.remoteAddress }),
      headers: {
        'content-type': 'application/json',
        ...(token === null ? {} : { authorization: `Bearer ${token}` }),
        ...over.headers,
      },
      body,
    });
  let rpcId = 0;
  const rpc = (method: string, params?: unknown) => ({
    jsonrpc: '2.0',
    id: ++rpcId,
    method,
    ...(params === undefined ? {} : { params }),
  });
  it('TC-MCP-003 access tokens: made on Max only, shown once, stored as a hash, limited and revocable', async () => {
    const pro = await onPlan('mcp-003-pro', MONTHLY);
    const refused = await newToken(pro.cookie);
    expect([refused.statusCode, refused.json<{ code: string }>().code]).toEqual([403, 'FORBIDDEN']);

    const max = await onPlan('mcp-003-max', MAX_MONTHLY);
    const made = await newToken(max.cookie, 'read', 'Claude Code');
    expect(made.statusCode).toBe(201);
    const { token, accessToken } = made.json<{
      token: string;
      accessToken: { id: string; prefix: string; scope: string };
    }>();
    expect(token).toMatch(/^dp_mcp_[A-Za-z0-9_-]{43}$/);
    expect(accessToken).toMatchObject({ scope: 'read', prefix: token.slice(0, 12) });

    // The list never has the token; the database has only its SHA-256.
    const list = await t.request('GET', '/v1/tokens', { cookie: max.cookie });
    expect(list.json()).toEqual([
      expect.objectContaining({ id: accessToken.id, name: 'Claude Code', lastUsedAt: null }),
    ]);
    expect(list.body).not.toContain(token);
    const rows = await t.database.db
      .select()
      .from(schema.accessTokens)
      .where(eq(schema.accessTokens.id, accessToken.id));
    expect(JSON.stringify(rows)).not.toContain(token.slice(12));
    expect(rows[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);

    // Ten at most; bad bodies refused.
    for (let i = 1; i < 10; i += 1) expect((await newToken(max.cookie)).statusCode).toBe(201);
    const eleventh = await newToken(max.cookie);
    expect([eleventh.statusCode, eleventh.json<{ code: string }>().code]).toEqual([
      409,
      'LIMIT_REACHED',
    ]);
    for (const body of [
      { name: 'x', scope: 'admin', expiresInDays: 30 },
      { name: 'x', scope: 'read', expiresInDays: 365 },
      { name: '', scope: 'read', expiresInDays: 30 },
      { name: 'x', scope: 'read', expiresInDays: 30, token: 'mine' },
    ])
      expect((await t.request('POST', '/v1/tokens', { cookie: max.cookie, body })).statusCode).toBe(
        400,
      );

    // Revoking: the owner only (another user's token is 404); then it no longer works.
    expect(
      (await t.request('DELETE', `/v1/tokens/${accessToken.id}`, { cookie: pro.cookie }))
        .statusCode,
    ).toBe(404);
    expect((await mcp(token, rpc('ping'))).statusCode).toBe(200);
    expect(
      (await t.request('DELETE', `/v1/tokens/${accessToken.id}`, { cookie: max.cookie }))
        .statusCode,
    ).toBe(204);
    expect((await mcp(token, rpc('ping'))).statusCode).toBe(401);
    const activity = await t.request('GET', '/v1/tokens/activity', { cookie: max.cookie });
    expect(activity.json<{ action: string }[]>().map((a) => a.action)).toContain('token.revoke');
    expect(activity.body).not.toContain(token);
  });

  it('TC-PN-013 panes export to a file and import from one, on Max only', async () => {
    type File = { panes: Record<string, unknown>[] } & Record<string, unknown>;
    const exportOf = (cookie: string, paneIds: string[]) =>
      t.request('POST', '/v1/panes/export', { cookie, body: { paneIds } });
    const importOf = (cookie: string, body: unknown) =>
      t.request('POST', '/v1/panes/import', { cookie, body });
    const paneCount = async (cookie: string) =>
      (await t.request('GET', '/v1/panes', { cookie })).json<unknown[]>().length;
    const newPane = async (cookie: string, name: string, draft: Record<string, string>) => {
      const id = (
        await t.request('POST', '/v1/panes', { cookie, body: { name, template: 'blank' } })
      ).json<{ id: string }>().id;
      const saved = await t.request('PUT', `/v1/panes/${id}/draft`, { cookie, body: draft });
      expect(saved.statusCode).toBe(200);
      return id;
    };
    const manifest = '{"name":"Zen","size":{"default":[3,3]}}';
    const file = (panes: Record<string, unknown>[]) => ({
      format: 'dotpane.panes',
      version: 1,
      exportedAt: t.clock.now().toISOString(),
      panes,
    });

    // Not on Max: both refused, nothing added.
    const pro = await onPlan('pn-013-pro', MONTHLY);
    const own = await newPane(pro.cookie, 'Mine', { html: '<p>x</p>', css: '', js: '', manifest });
    const proExport = await exportOf(pro.cookie, [own]);
    expect([proExport.statusCode, proExport.json<{ code: string }>().code]).toEqual([
      403,
      'FORBIDDEN',
    ]);
    const tiny = { name: 'Zen', gallerySlug: null, html: '', css: '', js: '', manifest };
    expect((await importOf(pro.cookie, file([tiny]))).statusCode).toBe(403);
    expect(await paneCount(pro.cookie)).toBe(1);

    // On Max: three panes out, in the order asked for, with their files and no secrets.
    const max = await onPlan('pn-013-max', MAX_MONTHLY);
    const zen = await newPane(max.cookie, 'Zen', {
      html: '<p>zen</p>',
      css: 'p{}',
      js: "dash.log('zen')",
      manifest,
    });
    expect(
      (await t.request('POST', `/v1/panes/${zen}/versions`, { cookie: max.cookie })).statusCode,
    ).toBe(201);
    const half = await newPane(max.cookie, 'Half done', {
      html: '',
      css: '',
      js: '',
      manifest: '{not json yet',
    });
    const clock = (
      await t.request('POST', '/v1/gallery/clock/use', {
        cookie: max.cookie,
        body: { name: 'My clock', canvasId: null },
      })
    ).json<{ paneId: string }>().paneId;
    const secret = await t.request('POST', '/v1/secrets', {
      cookie: max.cookie,
      body: { name: 'ZEN_TOKEN', value: 'zen-secret-value-13', allowedHosts: ['api.github.com'] },
    });
    expect(secret.statusCode).toBe(201);

    const out = await exportOf(max.cookie, [half, zen, clock]);
    expect(out.statusCode).toBe(200);
    const exported = out.json<File>();
    expect(exported).toMatchObject({ format: 'dotpane.panes', version: 1 });
    expect(exported.panes).toEqual([
      {
        name: 'Half done',
        gallerySlug: null,
        html: '',
        css: '',
        js: '',
        manifest: '{not json yet',
      },
      {
        name: 'Zen',
        gallerySlug: null,
        html: '<p>zen</p>',
        css: 'p{}',
        js: "dash.log('zen')",
        manifest,
      },
      expect.objectContaining({ name: 'My clock', gallerySlug: 'clock' }),
    ]);
    expect(out.body).not.toContain('zen-secret-value-13');
    expect(out.body).not.toContain(secret.json<{ id: string }>().id);

    // Another user's pane, or one id twice: refused, nothing leaks (SEC-11).
    expect((await exportOf(max.cookie, [zen, own])).statusCode).toBe(404);
    expect((await exportOf(max.cookie, [zen, zen])).statusCode).toBe(400);

    // Import: every pane comes back; a valid manifest becomes version 1; an unknown Gallery
    // slug is dropped, a real one kept with the Gallery's own code (the copy is then a Gallery
    // copy like any other), and dropped on other code, which would wear its badge (LR-53).
    const back = {
      ...exported,
      panes: [
        ...exported.panes,
        { ...tiny, gallerySlug: 'no-such-pane' },
        { ...tiny, name: 'Fake clock', gallerySlug: 'clock' },
      ],
    };
    const imported = await importOf(max.cookie, back);
    expect(imported.statusCode).toBe(201);
    const added = imported.json<{ panes: { id: string; name: string; versioned: boolean }[] }>();
    expect(added.panes.map((p) => [p.name, p.versioned])).toEqual([
      ['Half done', false],
      ['Zen', true],
      ['My clock', true],
      ['Zen', true],
      ['Fake clock', true],
    ]);
    const ids = added.panes.map((p) => p.id);
    const list = (await t.request('GET', '/v1/panes', { cookie: max.cookie })).json<
      { id: string; gallerySlug: string | null; latestVersionNumber: number | null }[]
    >();
    expect(list).toHaveLength(8);
    expect(ids.map((id) => list.find((p) => p.id === id)?.gallerySlug)).toEqual([
      null,
      null,
      'clock',
      null,
      null,
    ]);
    const zenAgain = await t.request('GET', `/v1/panes/${ids[1] ?? ''}/versions/1`, {
      cookie: max.cookie,
    });
    expect(zenAgain.json()).toMatchObject({ html: '<p>zen</p>', js: "dash.log('zen')" });

    // All or nothing: too many for the pane limit (Max's, FR-12.7), a pane too big, or not an
    // export file. Another Max user fills their panes up to the limit first.
    const many = file(Array.from({ length: 100 }, () => tiny));
    const filler = await onPlan('pn-013-full', MAX_MONTHLY);
    const maxPanes = limitsForPlan('max', t.config.limits).panesPerUser;
    for (let n = 0; n + 100 <= maxPanes; n += 100)
      expect((await importOf(filler.cookie, many)).statusCode).toBe(201);
    const full = await importOf(filler.cookie, many);
    expect([full.statusCode, full.json<{ code: string }>().code]).toEqual([409, 'LIMIT_REACHED']);
    const big = await importOf(max.cookie, file([tiny, { ...tiny, js: 'x'.repeat(262_145) }]));
    expect(big.statusCode).toBe(413);
    expect(big.json<{ errors: { path: string }[] }>().errors[0]?.path).toBe('panes.1');
    for (const bad of [
      { ...file([tiny]), format: 'something.else' },
      { ...file([tiny]), extra: true },
      file([{ ...tiny, secrets: { ZEN_TOKEN: 'x' } }]),
      file([]),
    ])
      expect((await importOf(max.cookie, bad)).statusCode).toBe(400);
    expect(await paneCount(max.cookie)).toBe(8);

    // A selection whose file would be too big to import again is refused at export.
    const chunk = 'x'.repeat(250_000);
    const heavy = await Promise.all(
      Array.from({ length: 9 }, (_, i) =>
        newPane(max.cookie, `Heavy ${String(i)}`, { html: '', css: '', js: chunk, manifest }),
      ),
    );
    expect((await exportOf(max.cookie, heavy)).statusCode).toBe(413);
    expect((await exportOf(max.cookie, heavy.slice(0, 7))).statusCode).toBe(200);
  });

  it('TC-GL-015 a Gallery copy opens on Max and closes again when the user leaves Max', async () => {
    const u = await onPlan('gl-015', MAX_MONTHLY);
    const used = await t.request('POST', '/v1/gallery/clock/use', {
      cookie: u.cookie,
      body: { name: 'Clock', canvasId: null },
    });
    expect(used.statusCode).toBe(201);
    const paneId = used.json<{ paneId: string }>().paneId;
    const detail = await t.request('GET', `/v1/panes/${paneId}`, { cookie: u.cookie });
    expect(detail.json()).toMatchObject({ locked: false, gallerySlug: 'clock' });
    expect(detail.json<{ draft: { js: string } | null }>().draft?.js).toContain('dash.');
    const draft = {
      html: '<p>mine</p>',
      css: '',
      js: "dash.log('mine')",
      manifest: '{"name":"Clock","size":{"default":[3,4]}}',
    };
    expect(
      (await t.request('PUT', `/v1/panes/${paneId}/draft`, { cookie: u.cookie, body: draft }))
        .statusCode,
    ).toBe(200);
    expect(
      (await t.request('POST', `/v1/panes/${paneId}/versions`, { cookie: u.cookie })).statusCode,
    ).toBe(201);
    const list = await t.request('GET', '/v1/panes', { cookie: u.cookie });
    expect(list.json()).toEqual([expect.objectContaining({ id: paneId, locked: false })]);

    // Back to Pro: the copy, with the user's changes, is locked again.
    paddle.now = new Date(t.clock.now().getTime() + 5000);
    expect((await changePlan(u.cookie, 'pro')).statusCode).toBe(200);
    const after = await t.request('GET', `/v1/panes/${paneId}`, { cookie: u.cookie });
    expect(after.json()).toMatchObject({ locked: true, draft: null });
    expect(
      (await t.request('GET', `/v1/panes/${paneId}/versions/2`, { cookie: u.cookie })).statusCode,
    ).toBe(403);
  });

  /** A subscription event with fields the fake event can't express, e.g. odd billing cycles. */
  function oddEvent(
    u: { customerId: string; subscriptionId: string },
    at: number,
    data: Record<string, unknown>,
  ) {
    const body = JSON.parse(
      subscriptionEvent({
        occurredAt: new Date(t.clock.now().getTime() + at),
        customerId: u.customerId,
        status: 'active',
        priceId: 'pri_01someoldprice000000000000',
        subscriptionId: u.subscriptionId,
      }),
    ) as { data: Record<string, unknown> };
    return JSON.stringify({ ...body, data: { ...body.data, ...data } });
  }

  it('a stored subscription at a price this api doesn’t name keeps a monthly or yearly cycle; any other is changed in Manage billing', async () => {
    const u = await onPlan('bil-cycle', MONTHLY);
    // The address's own Pro grant is taken away, so the plan comes from the subscription alone.
    await t.signIn(u.address, { plan: 'free' });
    const planOf = async () =>
      (await t.request('GET', '/v1/me', { cookie: u.cookie })).json<{ plan: string }>().plan;
    const steps: [Record<string, unknown>, 'month' | 'year' | null][] = [
      [{ billing_cycle: { interval: 'year', frequency: 1 } }, 'year'],
      [{ billing_cycle: { interval: 'month', frequency: 3 } }, null],
      [{ billing_cycle: { interval: 'week', frequency: 1 } }, null],
      [{ billing_cycle: null, items: [{ price: null }] }, null],
    ];
    for (const [i, [data, period]] of steps.entries()) {
      expect((await deliver(oddEvent(u, 1000 * (i + 1), data))).statusCode).toBe(200);
      expect(await billingOf(u.cookie), JSON.stringify(data)).toMatchObject({
        plan: 'pro',
        subscription: { status: 'active', plan: null, period },
      });
      // A live subscription at an unknown price counts as Pro for every limit, too.
      expect(await planOf()).toBe('pro');
    }
    const before = paddle.priceChanges.length;
    const res = await changePlan(u.cookie, 'max');
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      code: 'PLAN_CHANGE_UNAVAILABLE',
      detail: 'Change this plan in Manage billing.',
    });
    expect(paddle.priceChanges.length).toBe(before);

    // A stored subscription that lists no item at all is still the user's, at no known price.
    expect((await deliver(oddEvent(u, 9000, { items: [] }))).statusCode).toBe(200);
    expect(await billingOf(u.cookie)).toMatchObject({ plan: 'pro', subscription: { plan: null } });
    expect((await deliver(oddEvent(u, 10_000, { status: 'canceled', items: [] }))).statusCode).toBe(
      200,
    );
    expect(await planOf()).toBe('free');
  });

  it('Paddle failing a plan change is 503 (or 500 for a fault of the api’s own), never a refusal, and nothing changes', async () => {
    const u = await onPlan('bil-chg-fail', MONTHLY);
    const spy = vi.spyOn(paddle, 'changePrice');
    try {
      for (const [error, status, code] of [
        [new PaddleError(502, 'bad_gateway'), 503, 'BILLING_UNAVAILABLE'],
        [new PaddleError(400, 'unknown'), 503, 'BILLING_UNAVAILABLE'],
        [new TypeError('cannot read properties of undefined'), 500, 'INTERNAL'],
      ] as const) {
        spy.mockRejectedValueOnce(error);
        const res = await changePlan(u.cookie, 'max');
        expect(res.statusCode, String(error)).toBe(status);
        expect(res.json()).toMatchObject({ code });
        expect((await billingOf(u.cookie)).plan).toBe('pro');
      }
    } finally {
      spy.mockRestore();
    }
    expect(t.logs.text()).toContain('"code":"bad_gateway"');
  });
});
