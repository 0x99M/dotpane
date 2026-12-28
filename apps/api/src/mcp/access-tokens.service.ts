// MCP access tokens (FR-14, SEC-21): made, listed and revoked by their owner in Account, and
// checked on every MCP request. A token is `dp_mcp_` + 32 random bytes; only its SHA-256 is
// stored, it is shown once, it expires (30 or 90 days), and it works only while the user is on
// Max. Failed checks are rate limited per client IP, calls per token and per user (SEC-19).
import { randomToken, sha256Hex } from '@dotpane/crypto';
import { type Db, type Repositories, type User, authRepository } from '@dotpane/db';
import {
  type AccessTokenSummarySchema,
  type CreateAccessTokenRequestSchema,
  type CreateAccessTokenResponseSchema,
  MCP,
  type McpActivitySchema,
  OAUTH,
  hasMaxFeatures,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type * as z from 'zod';

import { BillingService } from '../billing/billing.service.ts';
import type { Clock } from '../clock.ts';
import type { Config } from '../config/env.ts';
import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import type { McpAuthContext } from '../http/request-context.ts';
import { type RateLimiter, enforce } from '../ratelimit/rate-limiter.ts';
import { CLOCK, CONFIG, DB, RATE_LIMITER, REPOS } from '../tokens.ts';
import { mcpResource, protectedResourceMetadataUrl } from './oauth.service.ts';

type Summary = z.infer<typeof AccessTokenSummarySchema>;

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
/** lastUsedAt is written at most this often per token, so busy agents don't write every call. */
const TOUCH_EVERY_MS = MINUTE_MS;

/**
 * RFC 6750 and the MCP authorization spec: the challenge names the protected-resource metadata
 * (RFC 9728) and the scopes, so a client can find how to sign in; a bad token also says why.
 */
function unauthenticated(invalid: boolean, appOrigin: string): AppError {
  const params = [
    'realm="dotpane"',
    `resource_metadata="${protectedResourceMetadataUrl(appOrigin)}"`,
    `scope="${OAUTH.scopes.join(' ')}"`,
    ...(invalid ? ['error="invalid_token"'] : []),
  ];
  return new AppError(401, 'UNAUTHENTICATED', 'A valid Dotpane access token is required.', {
    headers: { 'www-authenticate': `Bearer ${params.join(', ')}` },
  });
}

function summary(row: {
  id: string;
  name: string;
  prefix: string;
  scope: 'read' | 'build';
  createdAt: Date;
  expiresAt: Date;
  lastUsedAt: Date | null;
}): Summary {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scope: row.scope,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}

@Injectable()
export class AccessTokensService {
  readonly #db: Db;
  readonly #repos: Repositories;
  readonly #config: Config;
  readonly #clock: Clock;
  readonly #limiter: RateLimiter;
  readonly #billing: BillingService;

  constructor(
    @Inject(DB) db: Db,
    @Inject(REPOS) repos: Repositories,
    @Inject(CONFIG) config: Config,
    @Inject(CLOCK) clock: Clock,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
    @Inject(BillingService) billing: BillingService,
  ) {
    this.#db = db;
    this.#repos = repos;
    this.#config = config;
    this.#clock = clock;
    this.#limiter = limiter;
    this.#billing = billing;
  }

  async list(user: User): Promise<Summary[]> {
    return (await this.#repos.accessTokens.list(user.id, this.#clock.now())).map(summary);
  }

  /** Max only. The token is in this response and nowhere else, ever. */
  async create(
    user: User,
    body: z.infer<typeof CreateAccessTokenRequestSchema>,
    ip: string | null,
  ): Promise<z.infer<typeof CreateAccessTokenResponseSchema>> {
    await this.#requireMax(user);
    const now = this.#clock.now();
    const token = `${MCP.tokenPrefix}${randomToken(32)}`;
    const row = await this.#repos.accessTokens.create(
      user.id,
      {
        name: body.name,
        tokenHash: sha256Hex(token),
        prefix: token.slice(0, MCP.shownPrefixLength),
        scope: body.scope,
        expiresAt: new Date(now.getTime() + body.expiresInDays * DAY_MS),
      },
      { limit: this.#config.limits.mcpTokensPerUser, now },
    );
    await this.#audit(
      user.id,
      'token.create',
      row.id,
      { tokenName: row.name, scope: row.scope },
      ip,
    );
    return { token, accessToken: summary(row) };
  }

  /** Works on any plan, so a user who left Max can still revoke. Another user's token is 404. */
  async revoke(user: User, tokenId: string, ip: string | null): Promise<void> {
    const name = (await this.#repos.accessTokens.list(user.id, this.#clock.now())).find(
      (t) => t.id === tokenId,
    )?.name;
    if (!(await this.#repos.accessTokens.remove(user.id, tokenId))) throw notFound();
    await this.#audit(user.id, 'token.revoke', tokenId, { tokenName: name ?? null }, ip);
  }

  async activity(user: User): Promise<z.infer<typeof McpActivitySchema>> {
    const rows = await this.#repos.accessTokens.activity(user.id, MCP.activityLimit);
    return rows.map((r) => {
      const meta = r.meta ?? {};
      const text = (v: unknown) => (typeof v === 'string' ? v : null);
      return {
        action: r.action as
          'mcp.call' | 'token.create' | 'token.revoke' | 'oauth.grant' | 'oauth.revoke',
        tool: text(meta['tool']),
        ok: typeof meta['ok'] === 'boolean' ? meta['ok'] : null,
        tokenName: text(meta['tokenName']),
        createdAt: r.createdAt.toISOString(),
      };
    });
  }

  /**
   * The MCP route's authentication (SEC-21). Only `Authorization: Bearer dp_mcp_…` counts; a
   * session cookie never does. Then: the user must be on Max (403), and the token and the user
   * must be under their call limits (429).
   */
  async authenticate(
    authorization: string | string[] | undefined,
    ip: string | null,
  ): Promise<McpAuthContext> {
    const raw =
      typeof authorization === 'string' && authorization.startsWith('Bearer ')
        ? authorization.slice('Bearer '.length).trim()
        : undefined;
    if (raw === undefined) throw await this.#failed(ip, false);
    const now = this.#clock.now();
    const auth = OAUTH.accessTokenPattern.test(raw)
      ? await this.#oauthAccess(raw, now)
      : MCP.tokenPattern.test(raw)
        ? await this.#personal(raw, now)
        : undefined;
    // LR-01: nor do its personal tokens and OAuth grants.
    if (auth === undefined) throw await this.#failed(ip, true);
    if (auth.user.disabledAt !== null) throw await this.#failed(ip, true);
    const { user, token } = auth;
    await this.#requireMax(user);
    const { mcpCallsPerMinute, mcpCallsPerDay } = this.#config.limits;
    await enforce(() =>
      this.#limiter.fixedWindow(`mcp:token:${token.id}`, mcpCallsPerMinute, MINUTE_MS),
    );
    await enforce(() => this.#limiter.fixedWindow(`mcp:user:${user.id}`, mcpCallsPerDay, DAY_MS));
    return auth;
  }

  async #personal(raw: string, now: Date): Promise<McpAuthContext | undefined> {
    const found = await authRepository(this.#db).accessTokens.findValid(sha256Hex(raw), now);
    if (found === undefined) return undefined;
    const { token, user } = found;
    if (token.lastUsedAt === null || now.getTime() - token.lastUsedAt.getTime() > TOUCH_EVERY_MS)
      await authRepository(this.#db).accessTokens.touch(token.id, now);
    return {
      user,
      token: { id: token.id, name: token.name, scope: token.scope, kind: 'personal' },
    };
  }

  /** SEC-25: an OAuth access token works only for the resource it was issued for (RFC 8707). */
  async #oauthAccess(raw: string, now: Date): Promise<McpAuthContext | undefined> {
    const oauth = authRepository(this.#db).oauth;
    const found = await oauth.findAccess(sha256Hex(raw), now);
    if (found?.grant.resource !== mcpResource(this.#config.appOrigin)) return undefined;
    const { grant, user, clientName } = found;
    if (grant.lastUsedAt === null || now.getTime() - grant.lastUsedAt.getTime() > TOUCH_EVERY_MS)
      await oauth.touchGrant(grant.id, now);
    return { user, token: { id: grant.id, name: clientName, scope: grant.scope, kind: 'oauth' } };
  }

  /** One line per tool call in the audit log: which tool, with which token, and whether it worked. */
  async recordCall(
    auth: McpAuthContext,
    tool: string,
    ok: boolean,
    ip: string | null,
  ): Promise<void> {
    await this.#audit(
      auth.user.id,
      'mcp.call',
      auth.token.id,
      { tool, ok, tokenName: auth.token.name },
      ip,
    );
  }

  /** A failed check counts against the client IP; past the limit the answer is 429, not 401. */
  async #failed(ip: string | null, invalid: boolean): Promise<AppError> {
    try {
      await enforce(() =>
        this.#limiter.fixedWindow(
          `mcp:auth-fail:${ip ?? 'unknown'}`,
          MCP.failedAuthPerMinute,
          MINUTE_MS,
        ),
      );
    } catch (e) {
      if (e instanceof AppError) return e;
      throw e;
    }
    return unauthenticated(invalid, this.#config.appOrigin);
  }

  async #requireMax(user: User): Promise<void> {
    if (!hasMaxFeatures(await this.#billing.plan(user)))
      throw new AppError(403, 'FORBIDDEN', 'Connecting AI agents (MCP) is on the Max plan.');
  }

  #audit(
    userId: string,
    action: 'token.create' | 'token.revoke' | 'mcp.call',
    tokenId: string,
    meta: Record<string, unknown>,
    ip: string | null,
  ) {
    return authRepository(this.#db).audit.record({
      userId,
      action,
      targetType: 'access_token',
      targetId: tokenId,
      meta,
      ip,
    });
  }
}
