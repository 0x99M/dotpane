// Sessions (TDD §12, SEC-12): 256-bit random tokens, only sha256(token) stored, a new token on
// every login (fixation), sliding 30-day expiry, deleted on logout.
import { randomToken, sha256Hex } from '@dotpane/crypto';
import { authRepository, type Db, type DbOrTx, type User } from '@dotpane/db';
import { AUTH } from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';

import type { Clock } from '../../clock.ts';
import { serializeCookie } from '../../http/cookies.ts';
import { CLOCK, DB } from '../../tokens.ts';

/** base64url of 32 bytes. Anything else is rejected before touching the database. */
export const SESSION_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export interface SessionMeta {
  ip: string | null;
  userAgent: string | null;
}

export interface Authenticated {
  user: User;
  /** The raw token that authenticated (to re-send when the expiry slides). */
  token: string;
  sessionId: string;
  /** The expiry slid forward, so the cookie must be re-sent with a fresh Max-Age. */
  refreshed: boolean;
}

@Injectable()
export class SessionService {
  readonly #db: Db;
  readonly #clock: Clock;

  constructor(@Inject(DB) db: Db, @Inject(CLOCK) clock: Clock) {
    this.#db = db;
    this.#clock = clock;
  }

  /**
   * Creates a session for `userId` inside the caller's transaction and returns the raw token.
   * A session the browser already presented is deleted, so login always rotates (TC-AU-019).
   */
  async issue(
    tx: DbOrTx,
    userId: string,
    meta: SessionMeta,
    presentedToken: string | undefined,
  ): Promise<string> {
    const repo = authRepository(tx);
    if (presentedToken !== undefined && SESSION_TOKEN_RE.test(presentedToken))
      await repo.sessions.remove(sha256Hex(presentedToken));
    const token = randomToken(32);
    const now = this.#clock.now();
    await repo.sessions.create({
      id: sha256Hex(token),
      userId,
      now,
      expiresAt: new Date(now.getTime() + AUTH.sessionTtlMs),
      userAgent: meta.userAgent?.slice(0, 512) ?? null,
      ip: meta.ip,
    });
    return token;
  }

  async authenticate(token: string | undefined): Promise<Authenticated | undefined> {
    if (token === undefined || !SESSION_TOKEN_RE.test(token)) return undefined;
    const id = sha256Hex(token);
    const now = this.#clock.now();
    const repo = authRepository(this.#db);
    const found = await repo.sessions.findValid(id, now);
    // LR-01: a switched-off account's sessions stop working.
    if (found === undefined) return undefined;
    if (found.user.disabledAt !== null) return undefined;
    // OQ-35: when last_seen_at is older than a day, expires_at = now + 30 days.
    const stale = now.getTime() - found.session.lastSeenAt.getTime() > AUTH.sessionSlideAfterMs;
    if (stale) await repo.sessions.extend(id, now, new Date(now.getTime() + AUTH.sessionTtlMs));
    return { user: found.user, token, sessionId: id, refreshed: stale };
  }

  /** Deletes the session behind `token`; returns its user id if there was one. */
  async revoke(token: string | undefined): Promise<string | undefined> {
    if (token === undefined || !SESSION_TOKEN_RE.test(token)) return undefined;
    return authRepository(this.#db).sessions.remove(sha256Hex(token));
  }

  cookie(token: string): string {
    return serializeCookie(AUTH.sessionCookie, token, {
      maxAgeSeconds: AUTH.sessionTtlMs / 1000,
    });
  }

  clearCookie(): string {
    return serializeCookie(AUTH.sessionCookie, '', {
      maxAgeSeconds: 0,
    });
  }
}
