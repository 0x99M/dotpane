// Invite friends in the data layer (FR-16.7, FR-16.8, OQ-100): codes, who invited whom, the
// Invite page's summary, grants that end by themselves, and the job's building blocks.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { authRepository } from './repositories/auth.ts';
import { planFacts } from './repositories/billing.ts';
import {
  applyPendingReward,
  extendExpiringGrant,
  invitersWithQualified,
  makeOwedRewards,
  pendingRewardIds,
  recordReferral,
  referralCodeFor,
  referralSummary,
  referralsToCheck,
  setReferralProgress,
} from './repositories/referrals.ts';
import { createTestDatabase, createUser, type TestDatabase } from './testing/index.ts';

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t.destroy();
});

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-11-18T12:00:00.000Z');
let n = 0;
const code = () => `c${String(++n).padStart(7, '0')}`;

async function userWithEmail(label: string): Promise<{ id: string; email: string }> {
  const email = `${label}-${String(++n)}@e2e.dotpane.test`;
  return { id: await createUser(t.db, email), email };
}

async function subscribe(userId: string, status: string, priceId = 'pri_paid') {
  const tag = userId.replaceAll('-', '');
  await t.pool.query(
    `insert into billing (user_id, paddle_customer_id, subscription_id, status, price_id)
     values ($1, $2, $3, $4, $5)
     on conflict (user_id) do update set status = excluded.status, price_id = excluded.price_id`,
    [userId, `ctm_${tag}`, `sub_${tag}`, status, priceId],
  );
}

async function invited(inviterCode: string, label = 'friend') {
  const friend = await userWithEmail(label);
  expect(await recordReferral(t.db, friend.id, inviterCode)).toBe(true);
  return friend;
}

describe('invite codes and referrals', () => {
  it('TC-RF-001 a user gets one code, made on first use; a taken code is drawn again', async () => {
    const a = await createUser(t.db);
    const b = await createUser(t.db);
    const first = await referralCodeFor(t.db, a, () => 'aaaa1111');
    expect(first).toBe('aaaa1111');
    expect(await referralCodeFor(t.db, a, () => 'bbbb2222')).toBe('aaaa1111');
    const draws = ['aaaa1111', 'aaaa1111', 'cccc3333'];
    expect(await referralCodeFor(t.db, b, () => draws.shift() ?? 'x')).toBe('cccc3333');
    // Only lowercase letters and digits, eight of them.
    await expect(
      t.pool.query("insert into referral_codes (user_id, code) values ($1, 'ABCD1234')", [
        await createUser(t.db),
      ]),
    ).rejects.toThrow(/referral_codes_code_format/);
    const stuck = await createUser(t.db);
    await expect(referralCodeFor(t.db, stuck, () => 'aaaa1111')).rejects.toThrow(/no free/);
  });

  it('TC-RF-002 a new account is recorded once, for a known code that is not its own', async () => {
    const inviter = await createUser(t.db);
    const c = await referralCodeFor(t.db, inviter, code);
    const friend = await createUser(t.db);
    expect(await recordReferral(t.db, friend, 'zzzz9999')).toBe(false); // unknown
    expect(await recordReferral(t.db, friend, 'NOT-A-CODE')).toBe(false); // malformed
    expect(await recordReferral(t.db, inviter, c)).toBe(false); // their own
    expect(await recordReferral(t.db, friend, c)).toBe(true);
    const other = await createUser(t.db);
    const otherCode = await referralCodeFor(t.db, other, code);
    expect(await recordReferral(t.db, friend, otherCode)).toBe(false); // already invited
    const rows = await t.pool.query<{ inviter_id: string }>(
      'select inviter_id from referrals where invitee_id = $1',
      [friend],
    );
    expect(rows.rows).toEqual([{ inviter_id: inviter }]);
    await expect(
      t.pool.query('insert into referrals (inviter_id, invitee_id) values ($1, $1)', [other]),
    ).rejects.toThrow(/referrals_not_self/);
    // Deleting either account removes the referral.
    await t.pool.query('delete from users where id = $1', [friend]);
    expect(
      (await t.pool.query('select 1 from referrals where inviter_id = $1', [inviter])).rowCount,
    ).toBe(0);
  });

  it('TC-RF-004 the summary counts, lists newest first with statuses, and is the inviter’s own', async () => {
    const inviter = await createUser(t.db);
    const c = await referralCodeFor(t.db, inviter, code);
    const onFree = await invited(c, 'free');
    const paying = await invited(c, 'paying');
    const due = await invited(c, 'due');
    const counted = await invited(c, 'counted');
    await subscribe(paying.id, 'active');
    await subscribe(due.id, 'past_due');
    await subscribe(counted.id, 'canceled');
    await t.pool.query('update referrals set qualified_at = now() where invitee_id = $1', [
      counted.id,
    ]);
    // Join order decides "newest first".
    for (const [i, f] of [onFree, paying, due, counted].entries())
      await t.pool.query('update referrals set created_at = $2 where invitee_id = $1', [
        f.id,
        new Date(NOW.getTime() - (10 - i) * DAY),
      ]);
    await t.pool.query(
      'insert into referral_rewards (inviter_id, created_at) values ($1, $2), ($1, $3)',
      [inviter, new Date(NOW.getTime() - 10 * DAY), new Date(NOW.getTime() - 400 * DAY)],
    );
    const s = await referralSummary(t.db, inviter, NOW);
    expect(s).toMatchObject({ signedUp: 4, qualified: 1, rewards: 2, rewardsLastYear: 1 });
    expect(s.people.map((p) => [p.email, p.status])).toEqual([
      [counted.email, 'counted'],
      [due.email, 'paid'],
      [paying.email, 'paid'],
      [onFree.email, 'free'],
    ]);
    expect((await referralSummary(t.db, inviter, NOW, 2)).people).toHaveLength(2);
    // Another user sees none of it (SEC-11).
    const stranger = await createUser(t.db);
    expect(await referralSummary(t.db, stranger, NOW)).toEqual({
      signedUp: 0,
      qualified: 0,
      rewards: 0,
      rewardsLastYear: 0,
      people: [],
    });
  });
});

describe('grants that end by themselves (FR-16.8)', () => {
  it('TC-RF-003 an expired grant counts as none; a month extends; the plan CLI makes it permanent', async () => {
    const u = await userWithEmail('grant');
    const repo = authRepository(t.db);
    // No grant: Pro for 30 days from now.
    expect(await extendExpiringGrant(t.db, u.email, NOW)).toEqual({
      plan: 'pro',
      expiresAt: new Date(NOW.getTime() + 30 * DAY),
    });
    expect((await planFacts(t.db, u.id, NOW))?.grant).toBe('pro');
    // A second month starts where the first ends.
    expect((await extendExpiringGrant(t.db, u.email, NOW)).expiresAt).toEqual(
      new Date(NOW.getTime() + 60 * DAY),
    );
    const later = new Date(NOW.getTime() + 61 * DAY);
    expect((await planFacts(t.db, u.id, later))?.grant).toBeNull();
    // After it ended, a new month starts from then.
    expect((await extendExpiringGrant(t.db, u.email, later)).expiresAt).toEqual(
      new Date(later.getTime() + 30 * DAY),
    );
    // A running Max grant that ends by itself stays Max.
    await t.pool.query("update plan_grants set plan = 'max', expires_at = $2 where email = $1", [
      u.email,
      new Date(NOW.getTime() + 5 * DAY),
    ]);
    expect(await extendExpiringGrant(t.db, u.email, NOW)).toEqual({
      plan: 'max',
      expiresAt: new Date(NOW.getTime() + 35 * DAY),
    });
    // The plan CLI's grant is permanent and makes this one permanent.
    expect(await repo.planGrants.set(u.email, 'max', 'cli')).toBe('changed');
    expect(await repo.planGrants.set(u.email, 'max', 'cli')).toBe('same');
    expect((await repo.planGrants.list()).find((g) => g.email === u.email)?.expiresAt).toBeNull();
    expect((await planFacts(t.db, u.id, new Date(NOW.getTime() + 9999 * DAY)))?.grant).toBe('max');
    // A permanent grant is never shortened.
    await expect(extendExpiringGrant(t.db, u.email, NOW)).rejects.toThrow(/permanent/);
  });
});

describe('the referrals job’s building blocks', () => {
  it('TC-RF-011 three counted invitees make a month; reruns make no more; 12 a year at most', async () => {
    const inviter = await createUser(t.db);
    const c = await referralCodeFor(t.db, inviter, code);
    const friends: { id: string; email: string }[] = [];
    for (let i = 0; i < 7; i += 1) friends.push(await invited(c));
    const count = async (rows: typeof friends) => {
      for (const f of rows)
        await t.pool.query('update referrals set qualified_at = $2 where invitee_id = $1', [
          f.id,
          NOW,
        ]);
    };
    await count(friends.slice(0, 2));
    expect(await invitersWithQualified(t.db)).not.toContain(inviter);
    await count(friends.slice(2, 7));
    expect(await invitersWithQualified(t.db)).toContain(inviter);
    expect(await makeOwedRewards(t.db, inviter, NOW)).toBe(2);
    expect(await makeOwedRewards(t.db, inviter, NOW)).toBe(0);
    // An inviter with 40 counted invitees and 11 months this year: one more now, the rest later.
    const big = await createUser(t.db);
    const bc = await referralCodeFor(t.db, big, code);
    for (let i = 0; i < 40; i += 1) await invited(bc);
    await t.pool.query('update referrals set qualified_at = $2 where inviter_id = $1', [big, NOW]);
    await t.pool.query(
      'insert into referral_rewards (inviter_id, created_at) select $1, $2 from generate_series(1, 11)',
      [big, new Date(NOW.getTime() - 100 * DAY)],
    );
    expect(await makeOwedRewards(t.db, big, NOW)).toBe(1);
    expect(await makeOwedRewards(t.db, big, NOW)).toBe(0);
    // A year after the 11, room again: 13 owed in all, 12 made, one still owed.
    expect(await makeOwedRewards(t.db, big, new Date(NOW.getTime() + 300 * DAY))).toBe(1);
    expect(await makeOwedRewards(t.db, big, new Date(NOW.getTime() + 300 * DAY))).toBe(0);
    // An unknown inviter makes nothing.
    expect(await makeOwedRewards(t.db, '01930000-0000-7000-8000-00000000dead', NOW)).toBe(0);
  });

  it('progress, pending months and applying one under its lock', async () => {
    const inviter = await userWithEmail('inv');
    const c = await referralCodeFor(t.db, inviter.id, code);
    const friend = await invited(c);
    await subscribe(friend.id, 'active', 'pri_x');
    const id = (
      await t.pool.query<{ id: string }>('select id from referrals where invitee_id = $1', [
        friend.id,
      ])
    ).rows[0]?.id;
    if (id === undefined) throw new Error('no referral');
    expect((await referralsToCheck(t.db)).find((r) => r.id === id)).toEqual({
      id,
      paidSince: null,
      status: 'active',
      priceId: 'pri_x',
    });
    await setReferralProgress(t.db, id, { paidSince: NOW, qualifiedAt: NOW });
    // A referral that counts never changes again, and is no longer checked.
    await setReferralProgress(t.db, id, { paidSince: null, qualifiedAt: null });
    expect((await referralsToCheck(t.db)).some((r) => r.id === id)).toBe(false);

    const rewardId = (
      await t.pool.query<{ id: string }>(
        'insert into referral_rewards (inviter_id) values ($1) returning id',
        [inviter.id],
      )
    ).rows[0]?.id;
    if (rewardId === undefined) throw new Error('no reward');
    expect(await pendingRewardIds(t.db)).toContain(rewardId);
    // Kept waiting: nothing changes.
    expect(await applyPendingReward(t.db, rewardId, NOW, () => Promise.resolve(null))).toBeNull();
    expect(await pendingRewardIds(t.db)).toContain(rewardId);
    let seen: unknown;
    expect(
      await applyPendingReward(t.db, rewardId, NOW, (_tx, reward) => {
        seen = reward;
        return Promise.resolve('grant');
      }),
    ).toBe('grant');
    expect(seen).toMatchObject({
      id: rewardId,
      inviterId: inviter.id,
      email: inviter.email,
      subscriptionId: null,
      status: null,
      grant: null,
    });
    expect(await pendingRewardIds(t.db)).not.toContain(rewardId);
    // Already applied: skipped.
    expect(await applyPendingReward(t.db, rewardId, NOW, () => Promise.resolve('grant'))).toBe(
      'busy',
    );
  });
});
