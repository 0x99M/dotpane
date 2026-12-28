// The referrals job (TDD §18, FR-16.7, FR-16.8, OQ-100), run daily by Railway cron from the api's
// image (`node apps/api/dist/bin/referrals.js`). It lives in the api, not apps/jobs, because it
// moves Paddle payments with the api's Paddle client and price configuration. Three steps, each
// safe to run again:
//   1. An invitee on a live paid subscription starts (or keeps) a paid run; 30 days in a row make
//      them count for good. Anything else (no subscription, past_due, paused, canceled, a price
//      that isn't a paid plan's) ends the run, so the month must be unbroken.
//   2. Every three counted invitees owe the inviter a free month, at most 12 in any 365 days.
//   3. Each waiting month is applied, oldest first: a subscriber's next Paddle payment moves a
//      month later at no charge (LR-35: the date read and the date it moves to are saved first,
//      so a change Paddle made but answered late isn't made again); without a subscription, a 30-day Pro grant (extended, and never
//      replacing a better running grant). A past_due subscription, a scheduled cancellation or a
//      permanent grant without a subscription leave it waiting. One inviter's Paddle failure is
//      logged and the others go on.
// Logs hold counts, ids and Paddle's error codes; never an address or a key.
import {
  applyPendingReward,
  type Db,
  extendExpiringGrant,
  invitersWithQualified,
  makeOwedRewards,
  pendingRewardIds,
  type PendingReward,
  referralsToCheck,
  type RewardBillPlan,
  type RewardHow,
  setReferralProgress,
} from '@dotpane/db';
import { BILLING, REFERRALS } from '@dotpane/shared';
import type { Logger } from 'pino';

import { addCalendarMonth, type PaddleApi, PaddleError } from '../billing/paddle-client.ts';
import type { BillingConfig } from '../config/env.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ReferralsJobDeps {
  db: Db;
  now: Date;
  logger: Logger;
  /** Undefined when payments aren't configured: free months for subscribers then wait. */
  paddle: Pick<PaddleApi, 'nextBill' | 'moveNextBill'> | undefined;
  billing: BillingConfig | undefined;
}

export interface ReferralsJobResult {
  checked: number;
  started: number;
  broken: number;
  qualified: number;
  monthsMade: number;
  billingDate: number;
  grants: number;
  waiting: number;
  failed: number;
}

/** Whether a price is one of the configured paid plans' prices (Pro, Max or Ultra). */
export function isPaidPrice(priceId: string | null, billing: BillingConfig | undefined): boolean {
  if (priceId === null || billing === undefined) return false;
  return BILLING.plans.some((plan) => Object.values(billing.prices[plan]).includes(priceId));
}

export async function runReferrals(deps: ReferralsJobDeps): Promise<ReferralsJobResult> {
  const { db, now, logger } = deps;
  const result: ReferralsJobResult = {
    checked: 0,
    started: 0,
    broken: 0,
    qualified: 0,
    monthsMade: 0,
    billingDate: 0,
    grants: 0,
    waiting: 0,
    failed: 0,
  };

  // 1. Paid runs. LR-36: without the Paddle settings no price is a paid plan's, so every
  // invitee would look unpaid and lose their run: the step is skipped instead.
  const qualifyBefore = now.getTime() - REFERRALS.qualifyDays * DAY_MS;
  if (deps.billing === undefined)
    logger.warn('referrals: no Paddle settings; paid runs not checked');
  for (const r of deps.billing === undefined ? [] : await referralsToCheck(db)) {
    result.checked += 1;
    const paying = r.status === 'active' && isPaidPrice(r.priceId, deps.billing);
    if (!paying) {
      if (r.paidSince !== null) {
        await setReferralProgress(db, r.id, { paidSince: null, qualifiedAt: null });
        result.broken += 1;
      }
      continue;
    }
    const paidSince = r.paidSince ?? now;
    if (paidSince.getTime() <= qualifyBefore) {
      await setReferralProgress(db, r.id, { paidSince, qualifiedAt: now });
      result.qualified += 1;
    } else if (r.paidSince === null) {
      await setReferralProgress(db, r.id, { paidSince, qualifiedAt: null });
      result.started += 1;
    }
  }

  // 2. Free months owed.
  for (const inviterId of await invitersWithQualified(db))
    result.monthsMade += await makeOwedRewards(db, inviterId, now);

  // 3. Applying them.
  for (const rewardId of await pendingRewardIds(db)) {
    const attempt = { failed: false };
    let how: RewardHow | null | 'busy' | 'planned' = 'planned';
    try {
      // LR-35: a subscriber's month takes two transactions: the dates are saved and committed,
      // then Paddle moves the payment. A month whose dates had to be read again waits for the
      // next run.
      for (let pass = 0; pass < 2 && how === 'planned'; pass += 1)
        how = await applyPendingReward(db, rewardId, now, async (tx, reward) => {
          const outcome = await decide(reward, deps, () => {
            attempt.failed = true;
          });
          if (outcome === 'grant') await extendExpiringGrant(tx, reward.email, now);
          return outcome;
        });
    } catch (e) {
      // Nothing of this month was written; the next run tries again.
      logger.warn(
        { job: 'referrals', rewardId, kind: e instanceof Error ? e.name : typeof e },
        'free month not applied',
      );
      result.failed += 1;
      continue;
    }
    if (how === 'billing_date') result.billingDate += 1;
    else if (how === 'grant') result.grants += 1;
    else if (attempt.failed) result.failed += 1;
    else if (how === null || how === 'planned') result.waiting += 1;
  }
  return result;
}

/** How a waiting month is applied now, the dates to save first, or null to keep it waiting. */
async function decide(
  reward: PendingReward,
  deps: ReferralsJobDeps,
  onFailure: () => void,
): Promise<RewardHow | RewardBillPlan | null> {
  const { status, subscriptionId } = reward;
  // Paddle refuses changes to a past_due subscription: the month waits until it's paid.
  if (status === 'past_due') return null;
  if ((status === 'active' || status === 'trialing') && subscriptionId !== null) {
    // A subscription set to end has no next payment to move; the month waits for it to end.
    if (reward.cancelsAt !== null || deps.paddle === undefined) return null;
    try {
      return await moveBill(deps.paddle, subscriptionId, reward.bill);
    } catch (e) {
      onFailure();
      deps.logger.warn(
        {
          job: 'referrals',
          rewardId: reward.id,
          code: e instanceof PaddleError ? e.code : e instanceof Error ? e.name : 'error',
        },
        'free month not applied',
      );
      return null;
    }
  }
  // No subscription. A permanent grant keeps the month until they subscribe.
  if (reward.grant !== null && reward.grant.expiresAt === null) return null;
  return 'grant';
}

const sameTime = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) < 1000;

/**
 * LR-35. Without saved dates: read the next payment and return the dates to save. With them:
 * Paddle already at the saved target, in the same billing period, means an earlier move went
 * through (its answer was lost) and the month is applied; Paddle still at the saved date gets
 * the move; any other date (the subscriber was billed, or the date changed some other way) is
 * read again and saved, and moved on the next pass.
 */
async function moveBill(
  paddle: Pick<PaddleApi, 'nextBill' | 'moveNextBill'>,
  subscriptionId: string,
  saved: PendingReward['bill'],
): Promise<RewardHow | RewardBillPlan> {
  const current = await paddle.nextBill(subscriptionId);
  const replan = { billFrom: current.at, billTo: addCalendarMonth(current.at) };
  if (saved === null) return replan;
  const samePeriod =
    current.periodStartsAt === null || current.periodStartsAt.getTime() < saved.from.getTime();
  if (sameTime(current.at, saved.to) && samePeriod) return 'billing_date';
  if (!sameTime(current.at, saved.from)) return replan;
  await paddle.moveNextBill(subscriptionId, saved.to);
  return 'billing_date';
}

class JobTimeout extends Error {}

/** Runs the job once with a hard timeout. Exit codes: 0 done, 1 failed, 2 timed out (TDD §18). */
export async function runOnce(
  timeoutMs: number,
  logger: Logger,
  job: () => Promise<object>,
): Promise<number> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new JobTimeout());
    }, timeoutMs);
  });
  const started = Date.now();
  try {
    const result = await Promise.race([job(), timeout]);
    logger.info({ job: 'referrals', durationMs: Date.now() - started, ...result }, 'job done');
    return 0;
  } catch (error) {
    if (error instanceof JobTimeout) {
      logger.error({ job: 'referrals', timeoutMs }, 'job timed out');
      return 2;
    }
    logger.error(
      { job: 'referrals', kind: error instanceof Error ? error.name : typeof error },
      'job failed',
    );
    return 1;
  } finally {
    clearTimeout(timer);
  }
}
