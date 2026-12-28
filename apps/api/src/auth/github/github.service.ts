// GitHub sign-in (TDD §12, FR-01.2): Authorization Code + PKCE (S256) through our own client
// (oauth-client.ts; it replaced the deprecated arctic). Scopes `read:user user:email`. Only the verified
// *primary* email is used; an already-linked github_id wins over email matching (OQ-34).
import { authRepository, type Db, isUniqueViolation, type User } from '@dotpane/db';
import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import * as z from 'zod';

import type { Clock } from '../../clock.ts';
import type { Config } from '../../config/env.ts';
import { CLOCK, CONFIG, DB, LOGGER } from '../../tokens.ts';
import { type SessionMeta, SessionService } from '../session/session.service.ts';
import { maySignUp, normalizeEmail, recordInvite } from '../sign-in.ts';
import {
  newOAuthState,
  type OAuthState,
  openOAuthState,
  sealOAuthState,
  stateMatches,
} from './oauth-state.ts';
import { authorizationUrl, exchangeCode, type OAuthClientConfig } from './oauth-client.ts';

export const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
export const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
export const GITHUB_API = 'https://api.github.com';
export const GITHUB_SCOPES = ['read:user', 'user:email'];

const GithubUserSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().nullable().optional(),
  avatar_url: z.string().nullable().optional(),
});
const GithubEmailsSchema = z.array(
  z.object({ email: z.string(), primary: z.boolean(), verified: z.boolean() }),
);

export type GithubError = 'oauth_failed' | 'github_email_unverified' | 'invite_required';
export type GithubResult = { ok: true; token: string } | { ok: false; error: GithubError };

class GithubFailure extends Error {
  readonly error: GithubError;
  constructor(error: GithubError) {
    super(error);
    this.error = error;
  }
}

@Injectable()
export class GithubService {
  readonly #db: Db;
  readonly #clock: Clock;
  readonly #config: Config;
  readonly #logger: Logger;
  readonly #sessions: SessionService;

  constructor(
    @Inject(DB) db: Db,
    @Inject(CLOCK) clock: Clock,
    @Inject(CONFIG) config: Config,
    @Inject(LOGGER) logger: Logger,
    @Inject(SessionService) sessions: SessionService,
  ) {
    this.#db = db;
    this.#clock = clock;
    this.#config = config;
    this.#logger = logger;
    this.#sessions = sessions;
  }

  get redirectUri(): string {
    return `${this.#config.appOrigin}/api/v1/auth/github/callback`;
  }

  /** Whether GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are set (OQ-85). */
  get enabled(): boolean {
    return this.#config.github !== undefined;
  }

  #client(): OAuthClientConfig | undefined {
    const gh = this.#config.github;
    return gh === undefined
      ? undefined
      : { clientId: gh.clientId, clientSecret: gh.clientSecret, redirectUri: this.redirectUri };
  }

  /** The GitHub authorize URL and the sealed state cookie value; undefined if not configured. */
  start(): { url: URL; sealed: string } | undefined {
    const client = this.#client();
    if (client === undefined) return undefined;
    const state: OAuthState = newOAuthState();
    const url = authorizationUrl(GITHUB_AUTHORIZE_URL, client, {
      state: state.state,
      verifier: state.verifier,
      scopes: GITHUB_SCOPES,
    });
    return { url, sealed: sealOAuthState(this.#config.authCookieSecret, state, this.#clock.now()) };
  }

  async callback(
    query: { code?: unknown; state?: unknown },
    sealed: string | undefined,
    meta: SessionMeta,
    presentedSession: string | undefined,
    referral?: string,
  ): Promise<GithubResult> {
    const client = this.#client();
    const saved = openOAuthState(this.#config.authCookieSecret, sealed, this.#clock.now());
    const code = query.code;
    if (
      client === undefined ||
      saved === undefined ||
      !stateMatches(saved.state, query.state) ||
      typeof code !== 'string' ||
      code === '' ||
      code.length > 512
    )
      return { ok: false, error: 'oauth_failed' };
    try {
      const accessToken = await exchangeCode(GITHUB_TOKEN_URL, client, {
        code,
        verifier: saved.verifier,
      });
      const profile = await this.#profile(accessToken);
      const signedIn = await this.#signIn(profile, meta, presentedSession);
      // A new account is recorded as invited (FR-16.7); never a reason to fail the sign-in.
      if (signedIn.created) await recordInvite(this.#db, this.#logger, signedIn.userId, referral);
      return { ok: true, token: signedIn.token };
    } catch (e) {
      if (e instanceof GithubFailure) return { ok: false, error: e.error };
      // Logged by error name only: a message could carry provider or database text.
      this.#logger.warn({ kind: e instanceof Error ? e.name : typeof e }, 'github sign-in failed');
      return { ok: false, error: 'oauth_failed' };
    }
  }

  async #profile(accessToken: string) {
    const headers = {
      authorization: `Bearer ${accessToken}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'dotpane',
      'x-github-api-version': '2022-11-28',
    };
    const get = async (path: string): Promise<unknown> => {
      const res = await fetch(`${GITHUB_API}${path}`, {
        headers,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new GithubFailure('oauth_failed');
      return res.json();
    };
    const user = GithubUserSchema.safeParse(await get('/user'));
    const emails = GithubEmailsSchema.safeParse(await get('/user/emails'));
    if (!user.success || !emails.success) throw new GithubFailure('oauth_failed');
    const primary = emails.data.find((e) => e.primary);
    if (!primary?.verified) throw new GithubFailure('github_email_unverified');
    const email = normalizeEmail(primary.email);
    if (!z.email().safeParse(email).success) throw new GithubFailure('oauth_failed');
    return {
      githubId: String(user.data.id),
      email,
      // LR-69: the database holds at most 100 characters (users_name_length).
      name: user.data.name?.slice(0, 100) ?? null,
      avatarUrl:
        user.data.avatar_url?.startsWith('https://') === true ? user.data.avatar_url : null,
    };
  }

  async #signIn(
    profile: { githubId: string; email: string; name: string | null; avatarUrl: string | null },
    meta: SessionMeta,
    presentedSession: string | undefined,
  ): Promise<{ token: string; userId: string; created: boolean }> {
    const now = this.#clock.now();
    try {
      return await this.#db.transaction(async (tx) => {
        let created = false;
        const repo = authRepository(tx);
        let user: User | undefined = await repo.users.byGithubId(profile.githubId);
        if (user === undefined) {
          user = await repo.users.byEmail(profile.email);
          if (user !== undefined) {
            // A user already linked to a *different* GitHub account is not re-linked.
            if (!(await repo.users.linkGithub(user.id, profile.githubId, now)))
              throw new GithubFailure('oauth_failed');
          } else {
            if (!(await maySignUp(tx, this.#config, profile.email)))
              throw new GithubFailure('invite_required');
            user = await repo.users.create({
              email: profile.email,
              name: profile.name,
              avatarUrl: profile.avatarUrl,
              githubId: profile.githubId,
            });
            await repo.invites.markUsed(profile.email, now);
            created = true;
          }
        }
        // LR-01: a switched-off account can't sign in this way either.
        if (user.disabledAt !== null) throw new GithubFailure('oauth_failed');
        const token = await this.#sessions.issue(tx, user.id, meta, presentedSession);
        await repo.audit.record({
          userId: user.id,
          action: 'login',
          meta: { method: 'github' },
          ip: meta.ip,
        });
        return { token, userId: user.id, created };
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new GithubFailure('oauth_failed');
      throw e;
    }
  }
}
