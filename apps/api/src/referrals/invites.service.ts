// GET /invites (FR-16.7, FR-16.8, OQ-100): the user's invite link, made on first use, and how their
// invites are doing. Only the inviter's own referrals are read (SEC-11), and the people they
// invited are shown by the first letter of their address and its domain, nothing more.
import { randomFromAlphabet } from '@dotpane/crypto';
import {
  type Db,
  referralCodeFor,
  referralProgress,
  referralSummary,
  type User,
} from '@dotpane/db';
import { type InviteProgress, type InvitesResponse, REFERRALS } from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';

import type { Clock } from '../clock.ts';
import type { Config } from '../config/env.ts';
import { CLOCK, CONFIG, DB } from '../tokens.ts';

/** A fresh random invite code: 8 of `[a-z0-9]`, about 41 bits. */
export const newReferralCode = () =>
  randomFromAlphabet(REFERRALS.codeAlphabet, REFERRALS.codeLength);

/** `ada@example.com` → `a•••@example.com`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  const first = Array.from(email)[0] ?? '';
  return `${first}•••@${at === -1 ? '' : email.slice(at + 1)}`;
}

@Injectable()
export class InvitesService {
  readonly #db: Db;
  readonly #config: Config;
  readonly #clock: Clock;

  constructor(@Inject(DB) db: Db, @Inject(CONFIG) config: Config, @Inject(CLOCK) clock: Clock) {
    this.#db = db;
    this.#config = config;
    this.#clock = clock;
  }

  async invites(user: User): Promise<InvitesResponse> {
    const code = await referralCodeFor(this.#db, user.id, newReferralCode);
    const s = await referralSummary(this.#db, user.id, this.#clock.now());
    return {
      link: `${this.#config.appOrigin}${REFERRALS.linkPath}${code}`,
      code,
      signupOpen: this.#config.signupMode === 'open',
      signedUp: s.signedUp,
      qualified: s.qualified,
      monthsEarned: s.rewards,
      nextIn: REFERRALS.perFreeMonth - (s.qualified % REFERRALS.perFreeMonth),
      capReached: s.rewardsLastYear >= REFERRALS.maxMonthsPerYear,
      people: s.people.map((p) => ({
        who: maskEmail(p.email),
        joinedAt: p.joinedAt.toISOString(),
        status: p.status,
      })),
    };
  }

  /** OQ-116 (screen 16): each invited person's state, and for one who pays, the day of their run. */
  async progress(user: User): Promise<InviteProgress> {
    const now = this.#clock.now().getTime();
    const people = await referralProgress(this.#db, user.id);
    return {
      daysNeeded: REFERRALS.qualifyDays,
      people: people.map((p) => ({
        who: maskEmail(p.email),
        joinedAt: p.joinedAt.toISOString(),
        status: p.status,
        paidDay:
          p.paidSince === null
            ? null
            : Math.min(
                REFERRALS.qualifyDays,
                Math.max(1, Math.floor((now - p.paidSince.getTime()) / 86_400_000) + 1),
              ),
      })),
    };
  }
}
