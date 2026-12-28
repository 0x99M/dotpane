// OAuth 2.1 for agents (FR-14.6, SEC-25): Dotpane is the authorization server for its own MCP
// server, so claude.ai, ChatGPT and other MCP clients can connect with a sign-in and a consent
// page instead of a pasted token. Public clients only: PKCE S256 and no client secret. Clients
// register themselves (RFC 7591). Codes are single-use and short-lived; access tokens last an hour
// and are bound to the MCP server's URI (RFC 8707); refresh tokens rotate, and reusing one ends
// the whole grant (RFC 9700). Every code and token is random and stored only as its SHA-256.
import { randomToken, sha256Base64Url, sha256Hex } from '@dotpane/crypto';
import { type Db, type Repositories, type User, authRepository } from '@dotpane/db';
import { hasMaxFeatures, OAUTH } from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';

import { BillingService } from '../billing/billing.service.ts';
import type { Clock } from '../clock.ts';
import type { Config } from '../config/env.ts';
import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import { type RateLimiter, enforce } from '../ratelimit/rate-limiter.ts';
import { CLOCK, CONFIG, DB, RATE_LIMITER, REPOS } from '../tokens.ts';

type Scope = (typeof OAUTH.scopes)[number];
type Access = 'read' | 'build';

/** An OAuth error as RFC 6749 §5.2 spells it, with the HTTP status to send. */
export class OAuthError extends Error {
  readonly status: number;
  readonly error: string;
  constructor(status: number, error: string, description: string) {
    super(description);
    this.name = 'OAuthError';
    this.status = status;
    this.error = error;
  }
}

/** The canonical URI of the MCP server: what tokens are bound to (RFC 8707). */
export const mcpResource = (appOrigin: string) => `${new URL(appOrigin).origin}/api/v1/mcp`;
export const protectedResourceMetadataUrl = (appOrigin: string) =>
  `${new URL(appOrigin).origin}/.well-known/oauth-protected-resource/api/v1/mcp`;

const DAY_MS = 86_400_000;
const PKCE = /^[A-Za-z0-9._~-]{43,128}$/u;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/u;

/** https anywhere, or http on the loopback host only (native clients); no fragment. */
export function redirectUriAllowed(value: string): boolean {
  if (value.length > OAUTH.maxUrlLength) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash !== '' || value.includes('#') || url.username !== '' || url.password !== '')
    return false;
  if (url.protocol === 'https:') return url.hostname !== '';
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

const NAMES_DOTPANE = /d[o0]tpane/iu;

/**
 * An MCP client registers under its own name plus the name its user gave the server: Claude Code
 * sends "Claude Code (dotpane)" for a server added as `dotpane`, which is what our own docs say
 * to type. That label is the user's word for us, not the app's claim to be us, so it is dropped
 * and the rest is judged (LR-61). No regular expression over the whole name: its length is the
 * caller's.
 */
export function withoutServerLabel(name: string): string {
  if (!name.endsWith(')')) return name;
  const open = name.lastIndexOf('(');
  if (open < 0 || !NAMES_DOTPANE.test(name.slice(open))) return name;
  return name.slice(0, open).trim();
}

/** Same URI as the MCP server's, ignoring case in the scheme and host and one trailing slash. */
function sameResource(asked: string, canonical: string): boolean {
  try {
    const a = new URL(asked);
    const c = new URL(canonical);
    const path = (p: string) => p.replace(/\/$/u, '');
    return (
      a.origin === c.origin &&
      path(a.pathname) === path(c.pathname) &&
      a.search === '' &&
      a.hash === ''
    );
  } catch {
    return false;
  }
}

export interface AuthorizeParams {
  response_type?: string | undefined;
  client_id?: string | undefined;
  redirect_uri?: string | undefined;
  code_challenge?: string | undefined;
  code_challenge_method?: string | undefined;
  state?: string | undefined;
  scope?: string | undefined;
  resource?: string | undefined;
}

/** A checked request: either one to show the consent page for, or an error to send back. */
type Checked =
  | {
      kind: 'consent';
      clientId: string;
      clientName: string;
      redirectUri: string;
      challenge: string;
      state: string | undefined;
      maxAccess: Access;
    }
  | { kind: 'redirect'; to: string };

@Injectable()
export class OAuthService {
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

  get #issuer(): string {
    return new URL(this.#config.appOrigin).origin;
  }
  get #resource(): string {
    return mcpResource(this.#config.appOrigin);
  }
  get #oauth() {
    return authRepository(this.#db).oauth;
  }

  // --- discovery (RFC 9728, RFC 8414) -------------------------------------------------------

  protectedResourceMetadata() {
    return {
      resource: this.#resource,
      authorization_servers: [this.#issuer],
      scopes_supported: [...OAUTH.scopes],
      bearer_methods_supported: ['header'],
      resource_name: 'Dotpane',
      resource_documentation: 'https://dotpane.com/docs/mcp',
    };
  }

  authorizationServerMetadata() {
    const base = this.#issuer;
    return {
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/api/v1/oauth/token`,
      registration_endpoint: `${base}/api/v1/oauth/register`,
      revocation_endpoint: `${base}/api/v1/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [...OAUTH.scopes],
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: false,
      service_documentation: 'https://dotpane.com/docs/mcp',
    };
  }

  // --- registration (RFC 7591) --------------------------------------------------------------

  /** Public clients only. Unknown metadata is ignored; what Dotpane keeps is checked. */
  async register(body: unknown, ip: string | null) {
    await this.#limit(
      `oauth:register:${ip ?? 'unknown'}`,
      OAUTH.registrationsPerHourPerIp,
      3_600_000,
    );
    const meta = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
    const uris = meta['redirect_uris'];
    if (
      !Array.isArray(uris) ||
      uris.length === 0 ||
      uris.length > OAUTH.maxRedirectUris ||
      !uris.every((u): u is string => typeof u === 'string' && redirectUriAllowed(u))
    )
      throw new OAuthError(
        400,
        'invalid_redirect_uri',
        'redirect_uris must be 1 to 5 https URLs (or http on localhost), without fragments.',
      );
    const auth = meta['token_endpoint_auth_method'];
    if (auth !== undefined && auth !== 'none')
      throw new OAuthError(
        400,
        'invalid_client_metadata',
        'Only public clients are supported: token_endpoint_auth_method must be "none".',
      );
    const grants = meta['grant_types'];
    if (
      grants !== undefined &&
      (!Array.isArray(grants) ||
        !grants.every((g) => g === 'authorization_code' || g === 'refresh_token'))
    )
      throw new OAuthError(400, 'invalid_client_metadata', 'Unsupported grant_types.');
    const rawName = withoutServerLabel(
      typeof meta['client_name'] === 'string' ? meta['client_name'].trim() : '',
    );
    const name = (rawName === '' ? new URL(uris[0] ?? '').host : rawName).slice(
      0,
      OAUTH.maxClientNameLength,
    );
    // LR-61: anyone can register an app under any name; it may not pass for Dotpane's own.
    if (NAMES_DOTPANE.test(name))
      throw new OAuthError(400, 'invalid_client_metadata', 'client_name may not name Dotpane.');
    const id = `${OAUTH.clientIdPrefix}${randomToken(16)}`;
    await this.#oauth.createClient({ id, name, redirectUris: [...new Set(uris)], ip });
    return {
      client_id: id,
      client_id_issued_at: Math.floor(this.#clock.now().getTime() / 1000),
      client_name: name,
      redirect_uris: [...new Set(uris)],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  // --- authorization (the consent page) -----------------------------------------------------

  /**
   * The checks before the consent page. An unknown client or a redirect URI it didn't register
   * is an error shown here, never a redirect (an open redirect otherwise). Every other problem
   * goes back to the client's redirect URI as RFC 6749 §4.1.2.1 says, with `iss` (RFC 9207).
   */
  async #check(p: AuthorizeParams): Promise<Checked> {
    const client = p.client_id === undefined ? undefined : await this.#oauth.getClient(p.client_id);
    if (client === undefined)
      throw new AppError(400, 'VALIDATION_FAILED', 'This app isn’t registered with Dotpane.');
    const redirectUri =
      p.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
    if (redirectUri === undefined || !client.redirectUris.includes(redirectUri))
      throw new AppError(400, 'VALIDATION_FAILED', 'The app’s return address doesn’t match.');
    const back = (error: string, description: string): Checked => ({
      kind: 'redirect',
      to: this.#redirect(redirectUri, {
        error,
        error_description: description,
        ...(p.state === undefined ? {} : { state: p.state }),
      }),
    });
    if (p.response_type !== 'code')
      return back('unsupported_response_type', 'Use response_type=code.');
    if (
      p.code_challenge_method !== 'S256' ||
      p.code_challenge === undefined ||
      !CHALLENGE.test(p.code_challenge)
    )
      return back('invalid_request', 'PKCE with code_challenge_method=S256 is required.');
    if (p.state !== undefined && p.state.length > 500)
      return back('invalid_request', 'state is too long.');
    if (p.resource !== undefined && !sameResource(p.resource, this.#resource))
      return back('invalid_target', `resource must be ${this.#resource}.`);
    const asked = (p.scope ?? OAUTH.scopes.join(' ')).split(' ').filter((s) => s !== '');
    if (asked.length === 0 || !asked.every((s) => (OAUTH.scopes as readonly string[]).includes(s)))
      return back('invalid_scope', `Scopes are ${OAUTH.scopes.join(' and ')}.`);
    return {
      kind: 'consent',
      clientId: client.id,
      clientName: client.name,
      redirectUri,
      challenge: p.code_challenge,
      state: p.state,
      maxAccess: (asked as Scope[]).includes('mcp:build') ? 'build' : 'read',
    };
  }

  /** What the consent page shows, or where to send the browser instead. */
  async describe(user: User, p: AuthorizeParams) {
    const checked = await this.#check(p);
    if (checked.kind === 'redirect') return { redirect: checked.to };
    return {
      redirect: null,
      client: { name: checked.clientName, redirectHost: new URL(checked.redirectUri).host },
      maxAccess: checked.maxAccess,
      onMax: hasMaxFeatures(await this.#billing.plan(user)),
    };
  }

  /** The user's answer: a code for the client, or access_denied. Allowing needs Max. */
  async decide(
    user: User,
    p: AuthorizeParams,
    decision: 'allow' | 'deny',
    access: Access,
    ip: string | null,
  ): Promise<{ redirect: string }> {
    await this.#limit(`oauth:consent:${user.id}`, 30, 60_000);
    const checked = await this.#check(p);
    if (checked.kind === 'redirect') return { redirect: checked.to };
    const state = checked.state === undefined ? {} : { state: checked.state };
    if (decision === 'deny')
      return {
        redirect: this.#redirect(checked.redirectUri, {
          error: 'access_denied',
          error_description: 'The user said no.',
          ...state,
        }),
      };
    if (!hasMaxFeatures(await this.#billing.plan(user)))
      throw new AppError(403, 'FORBIDDEN', 'Connecting AI agents (MCP) is on the Max plan.');
    if (access === 'build' && checked.maxAccess !== 'build')
      throw new AppError(422, 'VALIDATION_FAILED', 'This app asked to read only.');
    const now = this.#clock.now();
    const code = `${OAUTH.codePrefix}${randomToken(32)}`;
    const grantId = await this.#oauth.createGrant({
      userId: user.id,
      clientId: checked.clientId,
      scope: access,
      resource: this.#resource,
      expiresAt: new Date(now.getTime() + OAUTH.grantDays * DAY_MS),
      code: {
        hash: sha256Hex(code),
        redirectUri: checked.redirectUri,
        challenge: checked.challenge,
        expiresAt: new Date(now.getTime() + OAUTH.codeTtlSeconds * 1000),
      },
    });
    await authRepository(this.#db).audit.record({
      userId: user.id,
      action: 'oauth.grant',
      targetType: 'oauth_grant',
      targetId: grantId,
      meta: { tokenName: checked.clientName, scope: access },
      ip,
    });
    return { redirect: this.#redirect(checked.redirectUri, { code, ...state }) };
  }

  // --- tokens -------------------------------------------------------------------------------

  async token(form: Record<string, unknown>, ip: string | null) {
    await this.#limit(`oauth:token:${ip ?? 'unknown'}`, OAUTH.tokenRequestsPerMinutePerIp, 60_000);
    const str = (k: string) => {
      const v = form[k];
      return typeof v === 'string' ? v : undefined;
    };
    const clientId = str('client_id');
    if (clientId === undefined || (await this.#oauth.getClient(clientId)) === undefined)
      throw new OAuthError(401, 'invalid_client', 'Unknown client_id.');
    const resource = str('resource');
    if (resource !== undefined && !sameResource(resource, this.#resource))
      throw new OAuthError(400, 'invalid_target', `resource must be ${this.#resource}.`);
    const now = this.#clock.now();

    if (str('grant_type') === 'authorization_code') {
      const code = str('code') ?? '';
      const verifier = str('code_verifier') ?? '';
      const used = await this.#oauth.useCode(sha256Hex(code), now);
      if (!used.ok) {
        // A code used twice: someone has a copy. End everything issued from it.
        if (used.reusedGrantId !== undefined) await this.#oauth.endGrant(used.reusedGrantId);
        throw new OAuthError(400, 'invalid_grant', 'The code is unknown or was already used.');
      }
      const challenge = sha256Base64Url(verifier);
      const valid =
        used.code.expiresAt > now &&
        used.grant.clientId === clientId &&
        used.code.redirectUri === str('redirect_uri') &&
        PKCE.test(verifier) &&
        challenge === used.code.codeChallenge;
      if (!valid) {
        await this.#oauth.endGrant(used.grant.id);
        throw new OAuthError(
          400,
          'invalid_grant',
          'The code, its client, redirect_uri or code_verifier don’t match.',
        );
      }
      return this.#issue(used.grant.id, used.grant.scope, used.grant.expiresAt, now);
    }

    if (str('grant_type') === 'refresh_token') {
      const used = await this.#oauth.useRefresh(sha256Hex(str('refresh_token') ?? ''), now);
      if (!used.ok) {
        // Rotation: an old refresh token used again means a copy exists. End the grant.
        if (used.reusedGrantId !== undefined) await this.#oauth.endGrant(used.reusedGrantId);
        throw new OAuthError(
          400,
          'invalid_grant',
          'The refresh token is unknown, used or expired.',
        );
      }
      if (used.grant.clientId !== clientId) {
        await this.#oauth.endGrant(used.grant.id);
        throw new OAuthError(400, 'invalid_grant', 'The refresh token belongs to another client.');
      }
      return this.#issue(used.grant.id, used.grant.scope, used.grant.expiresAt, now);
    }

    throw new OAuthError(400, 'unsupported_grant_type', 'Use authorization_code or refresh_token.');
  }

  async #issue(grantId: string, scope: Access, grantEnds: Date, now: Date) {
    const access = `${OAUTH.accessTokenPrefix}${randomToken(32)}`;
    const refresh = `${OAUTH.refreshTokenPrefix}${randomToken(32)}`;
    const accessEnds = new Date(
      Math.min(now.getTime() + OAUTH.accessTtlSeconds * 1000, grantEnds.getTime()),
    );
    await this.#oauth.addTokens(grantId, [
      { hash: sha256Hex(access), kind: 'access', expiresAt: accessEnds },
      { hash: sha256Hex(refresh), kind: 'refresh', expiresAt: grantEnds },
    ]);
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: Math.max(1, Math.round((accessEnds.getTime() - now.getTime()) / 1000)),
      refresh_token: refresh,
      scope: scope === 'build' ? 'mcp:read mcp:build' : 'mcp:read',
    };
  }

  /** RFC 7009: revoking either token of a grant ends the grant. Always 200. */
  async revoke(form: Record<string, unknown>, ip: string | null): Promise<void> {
    await this.#limit(`oauth:token:${ip ?? 'unknown'}`, OAUTH.tokenRequestsPerMinutePerIp, 60_000);
    const token = typeof form['token'] === 'string' ? form['token'] : '';
    const grantId = await this.#oauth.grantOfToken(sha256Hex(token));
    if (grantId !== undefined) await this.#oauth.endGrant(grantId);
  }

  // --- the user's connections (Account) ------------------------------------------------------

  async grants(user: User) {
    return (await this.#repos.oauthGrants.list(user.id, this.#clock.now())).map((g) => ({
      id: g.id,
      clientName: g.clientName,
      scope: g.scope,
      createdAt: g.createdAt.toISOString(),
      expiresAt: g.expiresAt.toISOString(),
      lastUsedAt: g.lastUsedAt?.toISOString() ?? null,
    }));
  }

  /** Works on any plan; another user's connection is 404. */
  async disconnect(user: User, grantId: string, ip: string | null): Promise<void> {
    const name = (await this.#repos.oauthGrants.list(user.id, this.#clock.now())).find(
      (g) => g.id === grantId,
    )?.clientName;
    if (!(await this.#repos.oauthGrants.remove(user.id, grantId))) throw notFound();
    await authRepository(this.#db).audit.record({
      userId: user.id,
      action: 'oauth.revoke',
      targetType: 'oauth_grant',
      targetId: grantId,
      meta: { tokenName: name ?? null },
      ip,
    });
  }

  #redirect(uri: string, params: Record<string, string>): string {
    const url = new URL(uri);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set('iss', this.#issuer);
    return url.toString();
  }

  async #limit(key: string, limit: number, windowMs: number): Promise<void> {
    await enforce(() => this.#limiter.fixedWindow(key, limit, windowMs));
  }
}
