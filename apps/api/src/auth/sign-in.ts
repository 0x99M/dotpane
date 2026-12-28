// What both sign-in methods share: who may create an account (FR-01.3), and who invited a new
// account (FR-16.7).
import { authRepository, type DbOrTx, isSharedAddress, recordReferral } from '@dotpane/db';
import { REFERRALS } from '@dotpane/shared';
import type { Logger } from 'pino';

import type { Config } from '../config/env.ts';

/**
 * Invite-only unless SIGNUP_MODE=open. Existing accounts never need an invite (OQ-33). An address
 * a canvas is shared with counts as invited (FR-20.9), so the person can open it on Free.
 */
export async function maySignUp(tx: DbOrTx, config: Config, email: string): Promise<boolean> {
  return (
    config.signupMode === 'open' ||
    (await authRepository(tx).invites.exists(email)) ||
    (await isSharedAddress(tx, email))
  );
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Where the browser lands after an auth redirect (paths on the app origin). */
export const AFTER_LOGIN = '/';
export const signInError = (code: string) => `/sign-in?error=${code}`;

/** The invite code an `/i/<code>` link left in the browser (`dp_ref`), if it looks like one. */
export function referralCode(cookies: ReadonlyMap<string, string>): string | undefined {
  const code = cookies.get(REFERRALS.cookie);
  return code !== undefined && REFERRALS.codePattern.test(code) ? code : undefined;
}

/**
 * Records who invited a just-created account (FR-16.7). Only called once the account exists, so
 * the code never lets anyone in: maySignUp has already decided (OQ-100). An unknown code, the
 * user's own, or a failure here changes nothing about the sign-in.
 */
export async function recordInvite(
  db: DbOrTx,
  logger: Logger,
  userId: string,
  code: string | undefined,
): Promise<void> {
  if (code === undefined) return;
  try {
    await recordReferral(db, userId, code);
  } catch (e) {
    // By error name only: a message could carry database text.
    logger.warn({ kind: e instanceof Error ? e.name : typeof e }, 'referral not recorded');
  }
}
