// LR-36: `billing sync <email>` catches up a plan after a lost Paddle notification, with the
// webhook's own rules. Against real Postgres and a stand-in Paddle; Paddle itself is never called.
import { planFacts } from '@dotpane/db';
import { createTestDatabase, createUser, type TestDatabase } from '@dotpane/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { type BillingConfig, loadConfig } from '../config/env.ts';
import { testEnv } from '../testing/env.ts';
import { FakePaddle, PADDLE_TEST_PRICES, paddleTestEnv } from '../testing/fake-paddle.ts';
import { type BillingCliDeps, runBillingCli } from './billing-cli.ts';

let t: TestDatabase;
let billing: BillingConfig;
let paddle: FakePaddle;
beforeAll(async () => {
  t = await createTestDatabase();
  const config = loadConfig(testEnv(paddleTestEnv()));
  if (config.billing === undefined) throw new Error('no billing config');
  billing = config.billing;
});
afterAll(async () => {
  await t.destroy();
});
beforeEach(() => {
  paddle = new FakePaddle();
});

async function cli(argv: string[], deps: Partial<BillingCliDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runBillingCli(
    argv,
    { db: t.db, paddle, billing, ...deps },
    { out: (l) => out.push(l), err: (l) => err.push(l) },
  );
  return { code, out: out.join('\n'), err: err.join('\n') };
}

let n = 0;
/** A user whose billing row has this customer and, optionally, a stored subscription. */
async function customer(
  label: string,
  stored?: { sub: string; status: string; priceId: string; eventAt: Date },
) {
  n += 1;
  const tag = `${label}${String(n)}${String(Date.now())}`;
  const email = `${label}-${String(n)}-${String(Date.now())}@e2e.dotpane.test`;
  const id = await createUser(t.db, email);
  const ctm = `ctm_${tag}`;
  await t.pool.query(
    `insert into billing (user_id, paddle_customer_id, subscription_id, status, price_id, event_at)
     values ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      ctm,
      stored?.sub ?? null,
      stored?.status ?? null,
      stored?.priceId ?? null,
      stored?.eventAt ?? null,
    ],
  );
  return { id, email, ctm, tag };
}

const entity = (
  id: string,
  ctm: string,
  status: string,
  priceId: string,
  updatedAt: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  status,
  customer_id: ctm,
  items: [{ price: { id: priceId } }],
  billing_cycle: { interval: 'month', frequency: 1 },
  current_billing_period: { ends_at: '2026-12-20T00:00:00Z' },
  scheduled_change: null,
  updated_at: updatedAt,
  ...extra,
});

async function stored(userId: string) {
  const { rows } = await t.pool.query<{ subscription_id: string | null; status: string | null }>(
    'select subscription_id, status from billing where user_id = $1',
    [userId],
  );
  return rows[0];
}

describe('billing sync (LR-36)', () => {
  it('TC-BIL-022 a missed cancellation or subscription is caught up; stale, second and other products change nothing', async () => {
    const now = new Date('2026-11-23T00:00:00Z');

    // A cancellation that never arrived: the plan ends.
    const missed = await customer('missedcancel');
    await t.pool.query(
      "update billing set subscription_id = $2, status = 'active', price_id = $3, event_at = $4 where user_id = $1",
      [missed.id, `sub_${missed.tag}`, PADDLE_TEST_PRICES.month, new Date('2026-11-01T00:00:00Z')],
    );
    expect((await planFacts(t.db, missed.id, now))?.status).toBe('active');
    paddle.customerSubs.set(missed.ctm, [
      entity(
        `sub_${missed.tag}`,
        missed.ctm,
        'canceled',
        PADDLE_TEST_PRICES.month,
        '2026-11-20T00:00:00Z',
      ),
    ]);
    const r1 = await cli(['sync', missed.email.toUpperCase()]);
    expect(r1.code).toBe(0);
    expect(r1.out).toContain(`sub_${missed.tag}\tcanceled\tpro\tapplied`);
    expect(await stored(missed.id)).toEqual({
      subscription_id: `sub_${missed.tag}`,
      status: 'canceled',
    });

    // A subscription whose first notification never arrived, next to another product's.
    const unseen = await customer('unseen');
    paddle.customerSubs.set(unseen.ctm, [
      entity(
        `sub_${unseen.tag}x`,
        unseen.ctm,
        'active',
        'pri_01otherproduct000000000000a',
        '2026-11-21T00:00:00Z',
      ),
      entity(
        `sub_${unseen.tag}`,
        unseen.ctm,
        'active',
        PADDLE_TEST_PRICES.maxMonth,
        '2026-11-20T00:00:00Z',
      ),
    ]);
    const r2 = await cli(['sync', unseen.email]);
    expect(r2.code).toBe(0);
    expect(r2.out).toContain(`sub_${unseen.tag}\tactive\tmax\tapplied`);
    expect(r2.out).not.toContain(`sub_${unseen.tag}x`);
    expect(await stored(unseen.id)).toEqual({
      subscription_id: `sub_${unseen.tag}`,
      status: 'active',
    });
    expect((await planFacts(t.db, unseen.id, now))?.priceId).toBe(PADDLE_TEST_PRICES.maxMonth);

    // Stored state newer than Paddle's answer: stale, unchanged.
    const newer = await customer('newer', {
      sub: 'sub_placeholder',
      status: 'active',
      priceId: PADDLE_TEST_PRICES.month,
      eventAt: new Date('2026-11-22T00:00:00Z'),
    });
    await t.pool.query('update billing set subscription_id = $2 where user_id = $1', [
      newer.id,
      `sub_${newer.tag}`,
    ]);
    paddle.customerSubs.set(newer.ctm, [
      entity(
        `sub_${newer.tag}`,
        newer.ctm,
        'past_due',
        PADDLE_TEST_PRICES.month,
        '2026-11-21T00:00:00Z',
      ),
    ]);
    expect((await cli(['sync', newer.email])).out).toContain('\tstale');
    expect(await stored(newer.id)).toEqual({
      subscription_id: `sub_${newer.tag}`,
      status: 'active',
    });

    // A second live subscription never replaces the first (LR-18), and the output says so.
    const second = await customer('second');
    await t.pool.query(
      "update billing set subscription_id = $2, status = 'active', price_id = $3, event_at = $4 where user_id = $1",
      [second.id, `sub_${second.tag}`, PADDLE_TEST_PRICES.month, new Date('2026-11-01T00:00:00Z')],
    );
    paddle.customerSubs.set(second.ctm, [
      entity(
        `sub_${second.tag}b`,
        second.ctm,
        'active',
        PADDLE_TEST_PRICES.year,
        '2026-11-21T00:00:00Z',
      ),
      entity(
        `sub_${second.tag}`,
        second.ctm,
        'active',
        PADDLE_TEST_PRICES.month,
        '2026-11-20T00:00:00Z',
      ),
    ]);
    const r4 = await cli(['sync', second.email]);
    // The stored one is applied first, whatever order Paddle sent them in.
    expect(r4.out.indexOf(`sub_${second.tag}\t`)).toBeLessThan(
      r4.out.indexOf(`sub_${second.tag}b`),
    );
    expect(r4.out).toContain('second_subscription (a second live subscription: refund it by hand)');
    expect(await stored(second.id)).toEqual({
      subscription_id: `sub_${second.tag}`,
      status: 'active',
    });

    // Each run is audited on the user, with counts only.
    const audit = await t.pool.query<{ meta: unknown }>(
      "select meta from audit_log where user_id = $1 and action = 'billing.sync'",
      [missed.id],
    );
    expect(audit.rows).toEqual([{ meta: { by: 'cli', subscriptions: 1, applied: 1 } }]);
  });

  it('TC-BIL-022 usage, unknown addresses, no Paddle and Paddle failures', async () => {
    expect((await cli([])).code).toBe(2);
    expect((await cli(['sync'])).code).toBe(2);
    expect((await cli(['sync', 'a@e2e.dotpane.test', 'extra'])).code).toBe(2);
    expect((await cli(['sync', 'not-an-address'])).err).toContain('not an email address');
    expect((await cli(['sync', 'a@e2e.dotpane.test'], { paddle: undefined })).code).toBe(2);
    expect((await cli(['sync', 'nobody-here@e2e.dotpane.test'])).out).toContain('has no account');

    const noCustomer = `nocustomer-${String(Date.now())}@e2e.dotpane.test`;
    await createUser(t.db, noCustomer);
    const r = await cli(['sync', noCustomer]);
    expect(r).toMatchObject({ code: 1 });
    expect(r.out).toContain('no Paddle customer');

    const failing = await customer('failing');
    paddle.failNext = 'internal_error';
    const f = await cli(['sync', failing.email]);
    expect(f.code).toBe(1);
    expect(f.err).toBe('billing: Paddle call failed (internal_error)');
    expect(f.err + f.out).not.toContain(billing.apiKey);

    // An entity Paddle sends in a shape we don't read is counted, not stored.
    const odd = await customer('odd');
    paddle.customerSubs.set(odd.ctm, [{ id: 'nope' }]);
    const o = await cli(['sync', odd.email]);
    expect(o.code).toBe(0);
    expect(o.err).toContain('1 subscription(s) Paddle sent were unreadable');
    expect(o.out).toContain('Paddle has no Dotpane subscription for this customer');
  });
});
