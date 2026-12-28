// The referrals job (TDD §18, FR-16.7, FR-16.8, OQ-100) against real Postgres and a stand-in
// Paddle. Paddle itself is never called.
import { planFacts, referralSummary } from '@dotpane/db';
import { createTestDatabase, createUser, type TestDatabase } from '@dotpane/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { type BillingConfig, loadConfig } from '../config/env.ts';
import { createLogger } from '../logging/logger.ts';
import { testEnv } from '../testing/env.ts';
import { FakePaddle, PADDLE_TEST_PRICES, paddleTestEnv } from '../testing/fake-paddle.ts';
import { LogCapture } from '../testing/log-capture.ts';
import { isPaidPrice, type ReferralsJobDeps, runOnce, runReferrals } from './referrals-job.ts';

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date('2026-11-18T04:30:00.000Z');
const at = (days: number) => new Date(T0.getTime() + days * DAY);

let t: TestDatabase;
let billing: BillingConfig;
let paddle: FakePaddle;
let logs: LogCapture;
beforeAll(async () => {
  t = await createTestDatabase();
  const config = loadConfig(testEnv(paddleTestEnv()));
  if (config.billing === undefined) throw new Error('no billing config');
  billing = config.billing;
});
afterAll(async () => {
  await t.destroy();
});
beforeEach(async () => {
  // Each test starts from no referrals, so the job's counts are the test's own.
  await t.pool.query('delete from referral_rewards');
  await t.pool.query('delete from referrals');
  // LR-36: counts kept on the inviter outlive their referrals; start each test from none.
  await t.pool.query('update users set referrals_counted = 0 where referrals_counted > 0');
  paddle = new FakePaddle();
  logs = new LogCapture();
});

const run = (now: Date, overrides: Partial<ReferralsJobDeps> = {}) =>
  runReferrals({
    db: t.db,
    now,
    logger: createLogger('debug', logs),
    paddle,
    billing,
    ...overrides,
  });

let n = 0;
async function user(label: string): Promise<{ id: string; email: string }> {
  const email = `${label}-${String(++n)}-${String(Date.now())}@e2e.dotpane.test`;
  return { id: await createUser(t.db, email), email };
}

async function setBilling(
  userId: string,
  status: string | null,
  options: { priceId?: string; cancelsAt?: Date } = {},
): Promise<string> {
  const sub = `sub_${userId.replaceAll('-', '')}`;
  await t.pool.query(
    `insert into billing (user_id, paddle_customer_id, subscription_id, status, price_id, cancels_at)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (user_id) do update set subscription_id = excluded.subscription_id,
       status = excluded.status, price_id = excluded.price_id, cancels_at = excluded.cancels_at`,
    [
      userId,
      `ctm_${userId.replaceAll('-', '')}`,
      status === null ? null : sub,
      status,
      options.priceId ?? PADDLE_TEST_PRICES.month,
      options.cancelsAt ?? null,
    ],
  );
  return sub;
}

async function refer(inviterId: string, label = 'friend'): Promise<string> {
  const friend = await user(label);
  await t.pool.query('insert into referrals (inviter_id, invitee_id) values ($1, $2)', [
    inviterId,
    friend.id,
  ]);
  return friend.id;
}

async function progress(inviteeId: string) {
  const r = await t.pool.query<{ paid_since: Date | null; qualified_at: Date | null }>(
    'select paid_since, qualified_at from referrals where invitee_id = $1',
    [inviteeId],
  );
  return r.rows[0];
}

/** An inviter with three invitees who already count, so the next run owes them a month. */
async function inviterOwedAMonth(label: string) {
  const inviter = await user(label);
  for (let i = 0; i < 3; i += 1) {
    const friend = await refer(inviter.id);
    await t.pool.query('update referrals set qualified_at = $2 where invitee_id = $1', [
      friend,
      T0,
    ]);
  }
  return inviter;
}

async function rewards(inviterId: string) {
  const r = await t.pool.query<{ how: string | null; applied_at: Date | null }>(
    'select how, applied_at from referral_rewards where inviter_id = $1 order by created_at, id',
    [inviterId],
  );
  return r.rows;
}

describe('referrals job: paid runs', () => {
  it('TC-RF-010 thirty days in a row on a paid plan count; a break starts again; reruns change nothing', async () => {
    const inviter = await user('inviter');
    const steady = await refer(inviter.id, 'steady');
    const unknownPrice = await refer(inviter.id, 'unknown-price');
    const trialing = await refer(inviter.id, 'trialing');
    const onFree = await refer(inviter.id, 'free');
    const breaks = await refer(inviter.id, 'breaks');
    await setBilling(steady, 'active');
    await setBilling(unknownPrice, 'active', { priceId: 'pri_01notours0000000000000000a' });
    await setBilling(trialing, 'trialing');
    await setBilling(breaks, 'active', { priceId: PADDLE_TEST_PRICES.ultraYear });

    expect(await run(T0)).toMatchObject({ checked: 5, started: 2, broken: 0, qualified: 0 });
    expect(await progress(steady)).toEqual({ paid_since: T0, qualified_at: null });
    for (const id of [unknownPrice, trialing, onFree])
      expect(await progress(id)).toEqual({ paid_since: null, qualified_at: null });
    // The same day again: nothing changes.
    expect(await run(T0)).toMatchObject({ started: 0, broken: 0, qualified: 0 });

    // A payment fails on day 10: the run ends. Paid again on day 11: a new run.
    await setBilling(breaks, 'past_due', { priceId: PADDLE_TEST_PRICES.ultraYear });
    expect(await run(at(10))).toMatchObject({ broken: 1 });
    expect(await progress(breaks)).toEqual({ paid_since: null, qualified_at: null });
    await setBilling(breaks, 'active', { priceId: PADDLE_TEST_PRICES.ultraYear });
    await run(at(11));
    expect(await progress(breaks)).toEqual({ paid_since: at(11), qualified_at: null });

    expect(await run(at(29.9))).toMatchObject({ qualified: 0 });
    expect(await run(at(30))).toMatchObject({ qualified: 1 });
    expect(await progress(steady)).toEqual({ paid_since: T0, qualified_at: at(30) });
    // Counted for good: cancelling later changes nothing.
    await setBilling(steady, 'canceled');
    expect(await run(at(31))).toMatchObject({ checked: 4, broken: 0 });
    expect(await progress(steady)).toEqual({ paid_since: T0, qualified_at: at(30) });

    // Paused and canceled end a run too.
    await setBilling(breaks, 'paused', { priceId: PADDLE_TEST_PRICES.ultraYear });
    expect(await run(at(40))).toMatchObject({ broken: 1, qualified: 0 });

    // Without the price configuration nobody's price is a paid plan's.
    expect(isPaidPrice(PADDLE_TEST_PRICES.month, undefined)).toBe(false);
    expect(isPaidPrice(null, billing)).toBe(false);
    expect(isPaidPrice(PADDLE_TEST_PRICES.maxMonth, billing)).toBe(true);
  });
});

describe('referrals job: free months', () => {
  it('TC-RF-017 without the Paddle settings, paid runs are left as they are (LR-36)', async () => {
    const inviter = await user('inviter-nb');
    const paying = await refer(inviter.id, 'paying-nb');
    await setBilling(paying, 'active');
    expect(await run(T0)).toMatchObject({ started: 1 });
    expect(await progress(paying)).toEqual({ paid_since: T0, qualified_at: null });
    // A run with no prices configured would see nobody paying: it checks nothing instead.
    expect(await run(T0, { billing: undefined })).toMatchObject({ checked: 0, broken: 0 });
    expect(await progress(paying)).toEqual({ paid_since: T0, qualified_at: null });
    expect(logs.text()).toContain('no Paddle settings');
  });

  it('TC-RF-012 a subscriber’s next payment moves a month; others get a Pro month; some wait; failures don’t stop the rest', async () => {
    const subscriber = await inviterOwedAMonth('subscriber');
    const subId = await setBilling(subscriber.id, 'active');
    paddle.nextBilledAt.set(subId, new Date('2026-12-31T10:00:00.000Z'));
    const freeUser = await inviterOwedAMonth('free');
    const permanent = await inviterOwedAMonth('permanent');
    await t.pool.query(
      "insert into plan_grants (email, plan, granted_by) values ($1, 'max', 'cli')",
      [permanent.email],
    );
    const pastDue = await inviterOwedAMonth('past-due');
    await setBilling(pastDue.id, 'past_due');
    const ending = await inviterOwedAMonth('ending');
    await setBilling(ending.id, 'active', { cancelsAt: at(20) });
    const failing = await inviterOwedAMonth('failing');
    const failingSub = await setBilling(failing.id, 'active');
    paddle.nextBilledAt.set(failingSub, at(5));
    paddle.failFor.set(failingSub, 'subscription_update_when_past_due');
    const canceled = await inviterOwedAMonth('canceled');
    await setBilling(canceled.id, 'canceled');

    const first = await run(T0);
    expect(first).toMatchObject({
      monthsMade: 7,
      billingDate: 1,
      grants: 2,
      waiting: 3,
      failed: 1,
    });
    // The subscriber: next payment from 31 Dec to 31 Jan, at no charge.
    expect(paddle.postponed).toEqual([
      {
        subscriptionId: subId,
        from: new Date('2026-12-31T10:00:00.000Z'),
        to: new Date('2027-01-31T10:00:00.000Z'),
      },
    ]);
    expect(await rewards(subscriber.id)).toEqual([{ how: 'billing_date', applied_at: T0 }]);
    // No subscription (never, or ended): a month of Pro that ends by itself.
    for (const u of [freeUser, canceled]) {
      expect(await rewards(u.id)).toEqual([{ how: 'grant', applied_at: T0 }]);
      expect((await planFacts(t.db, u.id, at(29)))?.grant).toBe('pro');
      expect((await planFacts(t.db, u.id, at(31)))?.grant).toBeNull();
    }
    // Waiting: a permanent grant, past due, a cancellation set; and Paddle's refusal.
    for (const u of [permanent, pastDue, ending, failing])
      expect(await rewards(u.id)).toEqual([{ how: null, applied_at: null }]);
    expect(logs.text()).toContain('subscription_update_when_past_due');

    // Rerun: nothing is made or applied twice; the failed one goes through now.
    const second = await run(T0);
    expect(second).toMatchObject({
      monthsMade: 0,
      billingDate: 1,
      grants: 0,
      waiting: 3,
      failed: 0,
    });
    expect(paddle.postponed.map((p) => p.subscriptionId)).toEqual([subId, failingSub]);

    // A second month for the free user starts where the first ends.
    for (let i = 0; i < 3; i += 1) {
      const friend = await refer(freeUser.id);
      await t.pool.query('update referrals set qualified_at = $2 where invitee_id = $1', [
        friend,
        at(1),
      ]);
    }
    expect(await run(at(1))).toMatchObject({ monthsMade: 1, grants: 1 });
    expect((await planFacts(t.db, freeUser.id, at(59)))?.grant).toBe('pro');
    expect((await planFacts(t.db, freeUser.id, at(61)))?.grant).toBeNull();

    // The past-due subscriber pays: the month goes to their billing date.
    const pastDueSub = await setBilling(pastDue.id, 'active');
    paddle.nextBilledAt.set(pastDueSub, at(3));
    expect(await run(at(2))).toMatchObject({ billingDate: 1, waiting: 2 });

    // Without Paddle configured, a subscriber's month waits.
    const noPaddle = await inviterOwedAMonth('no-paddle');
    await setBilling(noPaddle.id, 'active');
    expect(await run(at(2), { paddle: undefined })).toMatchObject({ billingDate: 0, waiting: 3 });

    // The logs hold ids and counts: no address, no key.
    const text = logs.text();
    for (const u of [subscriber, freeUser, permanent, pastDue, ending, failing, canceled])
      expect(text).not.toContain(u.email);
    expect(text).not.toContain(billing.apiKey);
  });

  it('TC-RF-019 an invitee who counted and then deleted their account still counts (LR-36)', async () => {
    const inviter = await user('inviter-deleted');
    const invitees: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const friend = await refer(inviter.id, 'counted-then-gone');
      await setBilling(friend, 'active');
      invitees.push(friend);
    }
    expect(await run(T0)).toMatchObject({ started: 3 });
    // Thirty days of paying: all three count, and the inviter is owed a month.
    expect(await run(at(31))).toMatchObject({ qualified: 3, monthsMade: 1 });
    // A rerun counts nobody twice.
    expect(await run(at(32))).toMatchObject({ qualified: 0, monthsMade: 0 });
    const counted = async () =>
      (
        await t.pool.query<{ referrals_counted: number }>(
          'select referrals_counted from users where id = $1',
          [inviter.id],
        )
      ).rows[0]?.referrals_counted;
    expect(await counted()).toBe(3);

    // One of them deletes their account: their referral goes, the count doesn't.
    await t.pool.query('delete from users where id = $1', [invitees[0]]);
    expect((await referralSummary(t.db, inviter.id, at(33))).qualified).toBe(3);
    // Three more count: six ever, so a second month, though only five referrals are left.
    for (let i = 0; i < 3; i += 1) {
      const friend = await refer(inviter.id, 'counted-later');
      await setBilling(friend, 'active');
    }
    await run(at(33));
    expect(await run(at(64))).toMatchObject({ qualified: 3, monthsMade: 1 });
    expect(await counted()).toBe(6);
    expect(await rewards(inviter.id)).toHaveLength(2);
    expect((await referralSummary(t.db, inviter.id, at(64))).qualified).toBe(6);
  });

  it('TC-RF-018 a free month whose Paddle answer was lost is applied once, not twice (LR-35)', async () => {
    const billDates = async (inviterId: string) =>
      (
        await t.pool.query<{ bill_from: Date | null; bill_to: Date | null }>(
          'select bill_from, bill_to from referral_rewards where inviter_id = $1',
          [inviterId],
        )
      ).rows;
    const dec31 = new Date('2026-12-31T10:00:00.000Z');
    const jan31 = new Date('2027-01-31T10:00:00.000Z');
    const feb28 = new Date('2027-02-28T10:00:00.000Z');

    // Paddle moves the payment but its answer never arrives: the month waits, its dates saved.
    const late = await inviterOwedAMonth('late-answer');
    const lateSub = await setBilling(late.id, 'active');
    paddle.nextBilledAt.set(lateSub, dec31);
    paddle.periodStarts.set(lateSub, new Date('2026-11-30T10:00:00.000Z'));
    paddle.loseAnswerFor.add(lateSub);
    expect(await run(T0)).toMatchObject({ billingDate: 0, failed: 1 });
    expect(await billDates(late.id)).toEqual([{ bill_from: dec31, bill_to: jan31 }]);
    expect(paddle.nextBilledAt.get(lateSub)).toEqual(jan31);
    // The next run finds Paddle already at the saved date: applied, and not moved again.
    expect(await run(at(1))).toMatchObject({ billingDate: 1, failed: 0 });
    expect(await rewards(late.id)).toEqual([{ how: 'billing_date', applied_at: at(1) }]);
    expect(paddle.postponed.filter((p) => p.subscriptionId === lateSub)).toHaveLength(1);
    expect(paddle.nextBilledAt.get(lateSub)).toEqual(jan31);

    // A move Paddle refused, then the subscriber was billed on 31 December as usual: the new
    // period starts on the saved date, so the month still has to be given, from the new date.
    const billed = await inviterOwedAMonth('billed-meanwhile');
    const billedSub = await setBilling(billed.id, 'active');
    paddle.nextBilledAt.set(billedSub, dec31);
    paddle.periodStarts.set(billedSub, new Date('2026-11-30T10:00:00.000Z'));
    paddle.failFor.set(billedSub, 'subscription_locked_pending_changes');
    expect(await run(T0)).toMatchObject({ billingDate: 0, failed: 1 });
    paddle.nextBilledAt.set(billedSub, jan31);
    paddle.periodStarts.set(billedSub, dec31);
    // The first pass reads the new date, the second moves it.
    expect(await run(at(44))).toMatchObject({ billingDate: 1 });
    expect(await billDates(billed.id)).toEqual([{ bill_from: jan31, bill_to: feb28 }]);
    expect(paddle.nextBilledAt.get(billedSub)).toEqual(feb28);
    expect(paddle.postponed.filter((p) => p.subscriptionId === billedSub)).toEqual([
      { subscriptionId: billedSub, from: jan31, to: feb28 },
    ]);
  });

  it('a database failure on one month is logged and the run goes on; runOnce reports the outcome', async () => {
    const inviter = await inviterOwedAMonth('db-fail');
    const sub = await setBilling(inviter.id, 'active');
    expect(await run(T0, { paddle: undefined })).toMatchObject({ monthsMade: 1, waiting: 1 });
    // The second transaction is applying the month: make it fail.
    let calls = 0;
    const flaky = new Proxy(t.db, {
      get(target, prop, receiver) {
        if (prop === 'transaction') {
          calls += 1;
          if (calls === 2) return () => Promise.reject(new Error('connection lost'));
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    expect(await run(T0, { db: flaky })).toMatchObject({ failed: 1, billingDate: 0 });
    expect(logs.text()).toContain('free month not applied');
    expect(logs.text()).not.toContain('connection lost');
    paddle.nextBilledAt.set(sub, at(9));
    expect(await run(T0)).toMatchObject({ billingDate: 1, failed: 0 });
    expect(await rewards(inviter.id)).toEqual([{ how: 'billing_date', applied_at: T0 }]);

    const logger = createLogger('info', logs);
    expect(await runOnce(1000, logger, () => Promise.resolve({ ok: 1 }))).toBe(0);
    expect(await runOnce(1000, logger, () => Promise.reject(new Error('boom')))).toBe(1);
    expect(
      await runOnce(
        5,
        logger,
        () =>
          new Promise((resolve) => {
            setTimeout(() => {
              resolve({});
            }, 200);
          }),
      ),
    ).toBe(2);
    expect(logs.text()).toContain('job timed out');
    expect(logs.text()).not.toContain('boom');
  });
});
