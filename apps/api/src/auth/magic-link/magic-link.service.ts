// Magic links (TDD §12, FR-01.1, SEC-12): 32 random bytes, only sha256 stored, single use,
// 15 minutes. POST always answers 202 the same way, whether or not the email may sign in, and
// the lookup and the email happen after the response so timing doesn't reveal it (OQ-01).
import { hmacSign, randomFromAlphabet, randomToken, sha256Hex } from '@dotpane/crypto';
import { authRepository, type Db, isUniqueViolation, referralInviterEmail } from '@dotpane/db';
import { AUTH } from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';

import type { Clock } from '../../clock.ts';
import type { Config } from '../../config/env.ts';
import { type MailMessage, magicLinkEmail, type Mailer } from '../../mail/mailer.ts';
import { enforce, type RateLimiter } from '../../ratelimit/rate-limiter.ts';
import { CLOCK, CONFIG, DB, LOGGER, MAILER, RATE_LIMITER } from '../../tokens.ts';
import { SESSION_TOKEN_RE, type SessionMeta, SessionService } from '../session/session.service.ts';
import { maskEmail } from '../../referrals/invites.service.ts';
import { maySignUp, normalizeEmail, recordInvite } from '../sign-in.ts';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAIL_ATTEMPTS = 3;
const MAIL_RETRY_MS = 1000;

/** OQ-115: the sign-in code in the email: 6 digits, as other apps send. */
export const SIGN_IN_CODE_LENGTH = 6;
export const SIGN_IN_CODE_RE = /^\d{6}$/;
/** Tries at a code per address, and per network, in the window below, right or wrong. */
const CODE_TRIES_PER_ADDRESS = 5;
const CODE_TRIES_PER_IP = 30;
const CODE_WINDOW_MS = 15 * 60 * 1000;

/** The app's page an emailed link opens (LR-74); the token follows in the fragment. */
export const MAGIC_LINK_PAGE = '/sign-in/link';

export type VerifyResult =
  { ok: true; token: string } | { ok: false; error: 'link_invalid' | 'invite_required' };

@Injectable()
export class MagicLinkService {
  readonly #db: Db;
  readonly #clock: Clock;
  readonly #config: Config;
  readonly #mailer: Mailer;
  readonly #logger: Logger;
  readonly #limiter: RateLimiter;
  readonly #sessions: SessionService;
  readonly #pending = new Set<Promise<void>>();

  constructor(
    @Inject(DB) db: Db,
    @Inject(CLOCK) clock: Clock,
    @Inject(CONFIG) config: Config,
    @Inject(MAILER) mailer: Mailer,
    @Inject(LOGGER) logger: Logger,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
    @Inject(SessionService) sessions: SessionService,
  ) {
    this.#db = db;
    this.#clock = clock;
    this.#config = config;
    this.#mailer = mailer;
    this.#logger = logger;
    this.#limiter = limiter;
    this.#sessions = sessions;
  }

  /** Rate limits (SEC-19), then issues the link in the background. */
  async request(rawEmail: string, ip: string | null): Promise<void> {
    const email = normalizeEmail(rawEmail);
    const limit = this.#config.limits.magicLinksPerHour;
    // LR-75: the asker's own limit first, and the address counts only when that passes, so
    // refused requests can't use up someone else's links. The email is hashed in the key (no
    // addresses in Redis), without a `+tag` (LR-77), so you+1@… to you+5@… are one inbox.
    await enforce(() =>
      this.#limiter.fixedWindow(`rl:magic-ip:${ip ?? 'unknown'}`, limit, HOUR_MS),
    );
    await enforce(() =>
      this.#limiter.fixedWindow(`rl:magic:${sha256Hex(withoutTag(email))}`, limit, HOUR_MS),
    );
    const task = this.#issue(email, ip).finally(() => this.#pending.delete(task));
    this.#pending.add(task);
  }

  /** Resolves when every background issue has finished (tests and graceful shutdown). */
  async settled(): Promise<void> {
    while (this.#pending.size > 0) await Promise.allSettled([...this.#pending]);
  }

  async #issue(email: string, ip: string | null): Promise<void> {
    try {
      const repo = authRepository(this.#db);
      const existing = await repo.users.byEmail(email);
      // LR-01: a switched-off account gets no link (and the api's answer is the same 202).
      if (existing?.disabledAt != null) return;
      const known = existing !== undefined;
      if (!known && !(await maySignUp(this.#db, this.#config, email))) return;
      // LR-77: a daily ceiling on emails to addresses without an account, so nobody can make
      // Dotpane mail strangers by the thousand; people with an account can always sign in.
      if (!known) {
        const cap = this.#config.limits.signUpEmailsPerDay;
        const day = await this.#limiter.fixedWindow('rl:magic-new', cap, DAY_MS);
        if (!day.allowed) {
          this.#logger.error({ cap }, 'sign-up email ceiling reached; no email sent');
          return;
        }
      }
      const token = randomToken(32);
      // OQ-115: and a code to type on the sign-in page instead, for another device.
      const code = randomFromAlphabet('0123456789', SIGN_IN_CODE_LENGTH);
      await repo.magicLinks.create({
        tokenHash: sha256Hex(token),
        email,
        expiresAt: new Date(this.#clock.now().getTime() + AUTH.magicLinkTtlMs),
        requestIp: ip,
        codeHash: this.#codeHash(email, code),
      });
      // LR-74: a page that signs in only on a click. The token is in the fragment, which the
      // browser never sends to a server, so it stays out of logs and Referer headers.
      const link = `${this.#config.appOrigin}${MAGIC_LINK_PAGE}#${token}`;
      await this.#sendWithRetry(magicLinkEmail(email, link, code));
    } catch (err) {
      this.#logger.error({ err }, 'magic link issue failed');
    }
  }

  /** LR-74: a refused email (the provider's rate limit, say) is tried twice more before giving up. */
  async #sendWithRetry(message: MailMessage): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.#mailer.send(message);
        return;
      } catch (err) {
        if (attempt >= MAIL_ATTEMPTS) throw err;
        this.#logger.warn({ attempt }, 'magic link email refused, trying again');
        await new Promise((r) => setTimeout(r, MAIL_RETRY_MS * attempt));
      }
    }
  }

  /** LR-74: the address a link is for, without using it, so the page can name the account. */
  async peek(token: string): Promise<string | undefined> {
    if (!SESSION_TOKEN_RE.test(token)) return undefined;
    return authRepository(this.#db).magicLinks.peek(sha256Hex(token), this.#clock.now());
  }

  /**
   * LR-36 (OQ-114): the masked address of whoever's invite code the browser holds, when `email`
   * has no account yet (an existing account is never re-invited) and the code isn't its own.
   */
  async invitedBy(email: string, code: string | undefined): Promise<string | undefined> {
    if (code === undefined) return undefined;
    if ((await authRepository(this.#db).users.byEmail(email)) !== undefined) return undefined;
    const inviter = await referralInviterEmail(this.#db, code);
    return inviter === undefined || inviter === email ? undefined : maskEmail(inviter);
  }

  /** OQ-115: keyed, since a 6-digit code would fall to a plain hash at once. */
  #codeHash(email: string, code: string): string {
    return hmacSign(this.#config.authCookieSecret, `dotpane-sign-in-code-v1:${email}:${code}`);
  }

  /**
   * Consumes the link and creates the session in one transaction (TC-AU-002…005). A new account
   * is then recorded as invited by the owner of `referral` (FR-16.7), if there is one.
   */
  async verify(
    token: unknown,
    meta: SessionMeta,
    presentedSession: string | undefined,
    referral?: string,
  ): Promise<VerifyResult> {
    if (typeof token !== 'string' || !SESSION_TOKEN_RE.test(token))
      return { ok: false, error: 'link_invalid' };
    return this.#signIn(
      'magic_link',
      (repo, now) => repo.magicLinks.consume(sha256Hex(token), now),
      meta,
      presentedSession,
      referral,
    );
  }

  /**
   * OQ-115: signs in with the code from the email, typed on the sign-in page. Every try counts,
   * right or wrong: 5 per address and 30 per network in 15 minutes, so a code (one in a million)
   * can't be guessed in the minutes it lives. A wrong code, an expired one, a used one and an
   * address with no link answer the same.
   */
  async verifyCode(
    rawEmail: string,
    code: string,
    meta: SessionMeta,
    presentedSession: string | undefined,
    referral?: string,
  ): Promise<VerifyResult> {
    const email = normalizeEmail(rawEmail);
    await enforce(() =>
      this.#limiter.fixedWindow(
        `rl:magic-code-ip:${meta.ip ?? 'unknown'}`,
        CODE_TRIES_PER_IP,
        CODE_WINDOW_MS,
      ),
    );
    await enforce(() =>
      this.#limiter.fixedWindow(
        `rl:magic-code:${sha256Hex(email)}`,
        CODE_TRIES_PER_ADDRESS,
        CODE_WINDOW_MS,
      ),
    );
    if (!SIGN_IN_CODE_RE.test(code)) return { ok: false, error: 'link_invalid' };
    const hash = this.#codeHash(email, code);
    return this.#signIn(
      'magic_code',
      async (repo, now) =>
        (await repo.magicLinks.consumeByCode(email, hash, now)) ? email : undefined,
      meta,
      presentedSession,
      referral,
    );
  }

  /** What both ways share once the link (or its code) is used: the account, the session. */
  async #signIn(
    method: 'magic_link' | 'magic_code',
    consume: (repo: ReturnType<typeof authRepository>, now: Date) => Promise<string | undefined>,
    meta: SessionMeta,
    presentedSession: string | undefined,
    referral?: string,
  ): Promise<VerifyResult> {
    const now = this.#clock.now();
    let created: string | undefined;
    let result: VerifyResult;
    try {
      result = await this.#db.transaction(async (tx): Promise<VerifyResult> => {
        const repo = authRepository(tx);
        const email = await consume(repo, now);
        if (email === undefined) return { ok: false, error: 'link_invalid' };
        let user = await repo.users.byEmail(email);
        if (user?.disabledAt != null) return { ok: false, error: 'link_invalid' };
        if (user === undefined) {
          // The invite may have been removed after the link was sent.
          if (!(await maySignUp(tx, this.#config, email)))
            return { ok: false, error: 'invite_required' };
          user = await repo.users.create({ email });
          await repo.invites.markUsed(email, now);
          created = user.id;
        }
        const session = await this.#sessions.issue(tx, user.id, meta, presentedSession);
        await repo.audit.record({
          userId: user.id,
          action: 'login',
          meta: { method },
          ip: meta.ip,
        });
        return { ok: true, token: session };
      });
    } catch (e) {
      // Two different links for a brand-new email verified at the same instant: one wins.
      if (isUniqueViolation(e)) return { ok: false, error: 'link_invalid' };
      throw e;
    }
    if (created !== undefined) await recordInvite(this.#db, this.#logger, created, referral);
    return result;
  }
}

/** `you+tag@example.com` → `you@example.com`, for the limiter's key only (LR-77). */
export function withoutTag(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return email;
  const local = email.slice(0, at);
  const plus = local.indexOf('+');
  return plus <= 0 ? email : `${local.slice(0, plus)}${email.slice(at)}`;
}
