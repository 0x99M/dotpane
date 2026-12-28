// Invite friends (FR-16.7, FR-16.8, OQ-100). Reads for the Invite page are scoped by the session
// user (SEC-11): an inviter sees only their own code, counts and invitees. The job functions at
// the bottom run for every inviter and are called only by the referrals job.
import { REFERRALS } from '@dotpane/shared';
import { and, asc, count, desc, eq, gte, isNotNull, isNull, sql } from 'drizzle-orm';

import type { Db, DbOrTx } from '../client.ts';
import {
  billing,
  planGrants,
  referralCodes,
  referralRewards,
  referrals,
  type SUBSCRIPTION_STATUSES,
  users,
} from '../schema.ts';
import { isUniqueViolation } from './auth.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The user's invite code, made on first use. `generate` draws a new random code; a code another
 * user already has is drawn again.
 */
export async function referralCodeFor(
  db: Db,
  userId: string,
  generate: () => string,
): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const [existing] = await db
      .select({ code: referralCodes.code })
      .from(referralCodes)
      .where(eq(referralCodes.userId, userId));
    if (existing !== undefined) return existing.code;
    try {
      await db
        .insert(referralCodes)
        .values({ userId, code: generate() })
        .onConflictDoNothing({ target: referralCodes.userId });
    } catch (e) {
      // Another user's code: draw again.
      if (!isUniqueViolation(e)) throw e;
    }
  }
  throw new Error('no free referral code after 5 attempts');
}

/**
 * Records that the new account `inviteeId` was invited by the owner of `code`. Nothing happens
 * for an unknown code, the invitee's own code, or an account already recorded as invited.
 * Returns whether a referral was recorded.
 */
export async function recordReferral(
  db: DbOrTx,
  inviteeId: string,
  code: string,
): Promise<boolean> {
  if (!REFERRALS.codePattern.test(code)) return false;
  const [owner] = await db
    .select({ userId: referralCodes.userId })
    .from(referralCodes)
    .where(eq(referralCodes.code, code));
  if (owner === undefined || owner.userId === inviteeId) return false;
  const rows = await db
    .insert(referrals)
    .values({ inviterId: owner.userId, inviteeId })
    .onConflictDoNothing({ target: referrals.inviteeId })
    .returning({ id: referrals.id });
  return rows.length === 1;
}

/**
 * LR-36 (OQ-114): the address of the account an invite code belongs to, so a new account's
 * sign-in page can say whose invite it is. Undefined for an unknown or malformed code.
 */
export async function referralInviterEmail(db: DbOrTx, code: string): Promise<string | undefined> {
  if (!REFERRALS.codePattern.test(code)) return undefined;
  const [row] = await db
    .select({ email: users.email })
    .from(referralCodes)
    .innerJoin(users, eq(users.id, referralCodes.userId))
    .where(eq(referralCodes.code, code));
  return row?.email;
}

export type ReferralStatus = 'free' | 'paid' | 'counted';

export interface ReferralSummary {
  signedUp: number;
  qualified: number;
  /** Free months made for the inviter, applied or waiting. */
  rewards: number;
  /** Free months made in the 365 days before `now`. */
  rewardsLastYear: number;
  /** Newest first, at most `limit`. */
  people: { email: string; joinedAt: Date; status: ReferralStatus }[];
}

/** What the Invite page shows the inviter (SEC-11: only their own referrals). */
export async function referralSummary(
  db: Db,
  inviterId: string,
  now: Date,
  limit: number = REFERRALS.peopleShown,
): Promise<ReferralSummary> {
  const [counts] = await db
    .select({
      signedUp: count(),
      qualified: sql<number>`count(${referrals.qualifiedAt})::int`,
    })
    .from(referrals)
    .where(eq(referrals.inviterId, inviterId));
  const ever = await countedEver(db, inviterId);
  const yearAgo = new Date(now.getTime() - 365 * DAY_MS);
  const [rewards] = await db
    .select({
      total: count(),
      lastYear: sql<number>`count(*) filter (where ${referralRewards.createdAt} > ${yearAgo})::int`,
    })
    .from(referralRewards)
    .where(eq(referralRewards.inviterId, inviterId));
  const people = await db
    .select({
      email: users.email,
      joinedAt: referrals.createdAt,
      qualifiedAt: referrals.qualifiedAt,
      status: billing.status,
    })
    .from(referrals)
    .innerJoin(users, eq(users.id, referrals.inviteeId))
    .leftJoin(billing, eq(billing.userId, referrals.inviteeId))
    .where(eq(referrals.inviterId, inviterId))
    .orderBy(desc(referrals.createdAt), desc(referrals.id))
    .limit(limit);
  return {
    signedUp: counts?.signedUp ?? 0,
    // LR-36: invitees who counted and then deleted their account still count.
    qualified: Math.max(counts?.qualified ?? 0, ever),
    rewards: rewards?.total ?? 0,
    rewardsLastYear: rewards?.lastYear ?? 0,
    people: people.map((p) => ({
      email: p.email,
      joinedAt: p.joinedAt,
      status:
        p.qualifiedAt !== null
          ? 'counted'
          : p.status === 'active' || p.status === 'past_due'
            ? 'paid'
            : 'free',
    })),
  };
}

/**
 * OQ-116: the inviter's people with when each one's paid run began (set by the referrals job),
 * for "day 12 of 30". SEC-11: only their own referrals.
 */
export async function referralProgress(
  db: Db,
  inviterId: string,
  limit: number = REFERRALS.peopleShown,
): Promise<{ email: string; joinedAt: Date; status: ReferralStatus; paidSince: Date | null }[]> {
  const people = await db
    .select({
      email: users.email,
      joinedAt: referrals.createdAt,
      qualifiedAt: referrals.qualifiedAt,
      paidSince: referrals.paidSince,
      status: billing.status,
    })
    .from(referrals)
    .innerJoin(users, eq(users.id, referrals.inviteeId))
    .leftJoin(billing, eq(billing.userId, referrals.inviteeId))
    .where(eq(referrals.inviterId, inviterId))
    .orderBy(desc(referrals.createdAt), desc(referrals.id))
    .limit(limit);
  return people.map((p) => {
    const status: ReferralStatus =
      p.qualifiedAt !== null
        ? 'counted'
        : p.status === 'active' || p.status === 'past_due'
          ? 'paid'
          : 'free';
    return {
      email: p.email,
      joinedAt: p.joinedAt,
      status,
      paidSince: status === 'paid' ? p.paidSince : null,
    };
  });
}

// --- the referrals job (TDD §18) -------------------------------------------------------------

export interface ReferralToCheck {
  id: string;
  paidSince: Date | null;
  status: (typeof SUBSCRIPTION_STATUSES)[number] | null;
  priceId: string | null;
}

/** Referrals that don't count yet, with the invitee's subscription. */
export function referralsToCheck(db: Db): Promise<ReferralToCheck[]> {
  return db
    .select({
      id: referrals.id,
      paidSince: referrals.paidSince,
      status: billing.status,
      priceId: billing.priceId,
    })
    .from(referrals)
    .leftJoin(billing, eq(billing.userId, referrals.inviteeId))
    .where(isNull(referrals.qualifiedAt))
    .orderBy(asc(referrals.createdAt));
}

/**
 * Sets a referral's paid run; a referral that already counts never changes. LR-36: the referral
 * that starts counting adds one to its inviter's `referrals_counted` in the same statement.
 */
export async function setReferralProgress(
  db: DbOrTx,
  id: string,
  progress: { paidSince: Date | null; qualifiedAt: Date | null },
): Promise<void> {
  if (progress.qualifiedAt === null) {
    await db
      .update(referrals)
      .set(progress)
      .where(and(eq(referrals.id, id), isNull(referrals.qualifiedAt)));
    return;
  }
  await db.execute(sql`
    with counted as (
      update ${referrals}
      set paid_since = ${progress.paidSince}, qualified_at = ${progress.qualifiedAt}
      where ${referrals.id} = ${id} and ${referrals.qualifiedAt} is null
      returning ${referrals.inviterId} as inviter_id
    )
    update ${users} set referrals_counted = ${users.referralsCounted} + 1
    from counted where ${users.id} = counted.inviter_id`);
}

/** LR-36: the invitees who ever counted for this inviter, deleted accounts included. */
async function countedEver(db: DbOrTx, inviterId: string): Promise<number> {
  const [row] = await db
    .select({ n: users.referralsCounted })
    .from(users)
    .where(eq(users.id, inviterId));
  return row?.n ?? 0;
}

/**
 * Inviters with at least `REFERRALS.perFreeMonth` counted invitees: counted now, or ever (LR-36).
 */
export async function invitersWithQualified(db: Db): Promise<string[]> {
  const now = await db
    .select({ inviterId: referrals.inviterId })
    .from(referrals)
    .where(isNotNull(referrals.qualifiedAt))
    .groupBy(referrals.inviterId)
    .having(gte(count(), REFERRALS.perFreeMonth));
  const ever = await db
    .select({ inviterId: users.id })
    .from(users)
    .where(gte(users.referralsCounted, REFERRALS.perFreeMonth));
  return [...new Set([...now, ...ever].map((r) => r.inviterId))];
}

/**
 * Makes the free months the inviter is owed: one per `perFreeMonth` qualified referrals, minus
 * those already made, and never more than `maxMonthsPerYear` in any 365 days (the rest wait for a
 * later run). Locks the inviter, so two runs can't both make the same month. Returns how many.
 */
export async function makeOwedRewards(db: Db, inviterId: string, now: Date): Promise<number> {
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: users.id, counted: users.referralsCounted })
      .from(users)
      .where(eq(users.id, inviterId))
      .for('no key update');
    if (locked === undefined) return 0;
    const [q] = await tx
      .select({ n: count() })
      .from(referrals)
      .where(and(eq(referrals.inviterId, inviterId), isNotNull(referrals.qualifiedAt)));
    const yearAgo = new Date(now.getTime() - 365 * DAY_MS);
    const [made] = await tx
      .select({
        total: count(),
        lastYear: sql<number>`count(*) filter (where ${referralRewards.createdAt} > ${yearAgo})::int`,
      })
      .from(referralRewards)
      .where(eq(referralRewards.inviterId, inviterId));
    // LR-36: counted ever, so an invitee who deleted their account isn't taken back.
    const counted = Math.max(q?.n ?? 0, locked.counted);
    const owed = Math.floor(counted / REFERRALS.perFreeMonth) - (made?.total ?? 0);
    const room = REFERRALS.maxMonthsPerYear - (made?.lastYear ?? 0);
    const n = Math.max(0, Math.min(owed, room));
    if (n > 0)
      await tx
        .insert(referralRewards)
        .values(Array.from({ length: n }, () => ({ inviterId, createdAt: now })));
    return n;
  });
}

/** Free months not applied yet, oldest first. */
export async function pendingRewardIds(db: Db): Promise<string[]> {
  const rows = await db
    .select({ id: referralRewards.id })
    .from(referralRewards)
    .where(isNull(referralRewards.appliedAt))
    .orderBy(asc(referralRewards.createdAt), asc(referralRewards.id));
  return rows.map((r) => r.id);
}

export interface PendingReward {
  id: string;
  inviterId: string;
  email: string;
  subscriptionId: string | null;
  status: (typeof SUBSCRIPTION_STATUSES)[number] | null;
  cancelsAt: Date | null;
  grant: { plan: 'pro' | 'max' | 'ultra'; expiresAt: Date | null } | null;
  /** LR-35: the payment date read from Paddle and the one it is being moved to, once saved. */
  bill: { from: Date; to: Date } | null;
}

export type RewardHow = 'billing_date' | 'grant';

/** LR-35: what `apply` returns to save a subscriber's dates before Paddle is asked to move them. */
export interface RewardBillPlan {
  billFrom: Date;
  billTo: Date;
}

/**
 * Runs `apply` for one waiting free month, holding its row lock, and marks it applied with the
 * `how` that `apply` returns (null: it keeps waiting). A month another run holds, or one already
 * applied, is skipped ('busy'). `apply` gets the transaction, so a grant it writes commits
 * together with the month being marked applied. LR-35: `apply` may instead return the dates of a
 * subscriber's payment move, which are saved ('planned') and committed before Paddle is called,
 * on a second call.
 */
export async function applyPendingReward(
  db: Db,
  rewardId: string,
  now: Date,
  apply: (tx: DbOrTx, reward: PendingReward) => Promise<RewardHow | RewardBillPlan | null>,
): Promise<RewardHow | null | 'busy' | 'planned'> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: referralRewards.id,
        inviterId: referralRewards.inviterId,
        email: users.email,
        subscriptionId: billing.subscriptionId,
        status: billing.status,
        cancelsAt: billing.cancelsAt,
        grantPlan: planGrants.plan,
        grantExpiresAt: planGrants.expiresAt,
        billFrom: referralRewards.billFrom,
        billTo: referralRewards.billTo,
      })
      .from(referralRewards)
      .innerJoin(users, eq(users.id, referralRewards.inviterId))
      .leftJoin(billing, eq(billing.userId, referralRewards.inviterId))
      .leftJoin(planGrants, eq(planGrants.email, users.email))
      .where(and(eq(referralRewards.id, rewardId), isNull(referralRewards.appliedAt)))
      .for('update', { of: referralRewards, skipLocked: true });
    if (row === undefined) return 'busy';
    const how = await apply(tx, {
      id: row.id,
      inviterId: row.inviterId,
      email: row.email,
      subscriptionId: row.subscriptionId,
      status: row.status,
      cancelsAt: row.cancelsAt,
      grant: row.grantPlan === null ? null : { plan: row.grantPlan, expiresAt: row.grantExpiresAt },
      bill:
        row.billFrom === null || row.billTo === null
          ? null
          : { from: row.billFrom, to: row.billTo },
    });
    if (how !== null && typeof how === 'object') {
      await tx
        .update(referralRewards)
        .set({ billFrom: how.billFrom, billTo: how.billTo })
        .where(eq(referralRewards.id, rewardId));
      return 'planned';
    }
    if (how !== null)
      await tx
        .update(referralRewards)
        .set({ appliedAt: now, how })
        .where(eq(referralRewards.id, rewardId));
    return how;
  });
}

/**
 * A month of Pro for an address without a subscription (FR-16.8): a grant that ends by itself,
 * `days` after the later of now and the end of the address's current expiring grant. A better
 * plan in a grant that hasn't ended is kept. Never called for a permanent grant, which it would
 * shorten; that case throws.
 */
export async function extendExpiringGrant(
  db: DbOrTx,
  email: string,
  now: Date,
  days: number = REFERRALS.grantDays,
): Promise<{ plan: 'pro' | 'max' | 'ultra'; expiresAt: Date }> {
  const [current] = await db
    .select({ plan: planGrants.plan, expiresAt: planGrants.expiresAt })
    .from(planGrants)
    .where(eq(planGrants.email, email))
    .for('update');
  if (current?.expiresAt === null) throw new Error('the address has a permanent grant');
  const running = current?.expiresAt != null && current.expiresAt > now ? current : undefined;
  const from = running?.expiresAt ?? now;
  const plan = running?.plan ?? 'pro';
  const expiresAt = new Date(from.getTime() + days * DAY_MS);
  await db
    .insert(planGrants)
    .values({ email, plan, grantedBy: 'referral', expiresAt })
    .onConflictDoUpdate({
      target: planGrants.email,
      set: { plan, grantedBy: 'referral', expiresAt },
    });
  return { plan, expiresAt };
}

/** Whether a grant counts at `now`: permanent, or not ended yet. */
export const grantActiveAt = (now: Date) =>
  sql`(${planGrants.expiresAt} IS NULL OR ${planGrants.expiresAt} > ${now})`;
