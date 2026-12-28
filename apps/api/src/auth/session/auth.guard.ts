// Global guard: every route needs a valid session unless marked @Public() (TC-AU-025). The MCP
// route, marked @BearerAuth(), needs a bearer access token instead, and ignores the session
// cookie entirely (FR-14, SEC-21): an agent never acts with the browser's session.
// It also applies the general request limits (SEC-19): per client IP on every route, and per
// user once signed in, except on the routes with tighter limits of their own (the proxy and
// pane storage, per user and per pane) and health checks. These are a brake on floods, not a
// quota, so if Redis can't answer they let the request through and log it; the specific limits
// still fail closed.
import { AUTH } from '@dotpane/shared';
import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';

import type { Config } from '../../config/env.ts';
import { parseCookies } from '../../http/cookies.ts';
import { AppError } from '../../http/problem.ts';
import { AccessTokensService } from '../../mcp/access-tokens.service.ts';
import {
  type RateLimiter,
  rateLimited,
  RateLimitUnavailableError,
} from '../../ratelimit/rate-limiter.ts';
import { CONFIG, LOGGER, RATE_LIMITER } from '../../tokens.ts';
import { BEARER_ROUTE, PUBLIC_ROUTE } from '../public.ts';
import { SessionService } from './session.service.ts';

/** Health checks: no limit at all. */
const HEALTH = /^\/(healthz|readyz)$/;
/**
 * Routes with tighter per-plan limits of their own. LR-37: they still get the per-address brake
 * and a looser per-user one, before any database work, so a flood of refused calls costs little.
 */
const OWN_LIMITS = /^\/v1\/proxy$|^\/v1\/instances\/:id\/storage(\/|$)/;
/** The per-user brake on OWN_LIMITS routes, as a multiple of the general one. */
const OWN_LIMITS_FACTOR = 4;

@Injectable()
export class AuthGuard implements CanActivate {
  readonly #reflector: Reflector;
  readonly #sessions: SessionService;
  readonly #tokens: AccessTokensService;
  readonly #limiter: RateLimiter;
  readonly #config: Config;
  readonly #logger: Logger;

  constructor(
    @Inject(Reflector) reflector: Reflector,
    @Inject(SessionService) sessions: SessionService,
    @Inject(AccessTokensService) tokens: AccessTokensService,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
    @Inject(CONFIG) config: Config,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.#reflector = reflector;
    this.#sessions = sessions;
    this.#tokens = tokens;
    this.#limiter = limiter;
    this.#config = config;
    this.#logger = logger;
  }

  /** One request against `key`'s window; 429 with Retry-After past it (SEC-19). */
  async #brake(key: string, limit: number): Promise<void> {
    let result;
    try {
      result = await this.#limiter.slidingWindow(key, limit, 60_000);
    } catch (e) {
      if (!(e instanceof RateLimitUnavailableError)) throw e;
      this.#logger.warn('general rate limit unavailable; request let through');
      return;
    }
    if (!result.allowed) throw rateLimited(result.retryAfterSeconds);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const http = context.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const route = request.routeOptions.url ?? '';
    const limited = !HEALTH.test(route);
    const own = OWN_LIMITS.test(route);
    if (limited)
      await this.#brake(
        `rl:api-ip:${request.clientIp ?? 'unknown'}`,
        this.#config.limits.apiPerMinutePerIp,
      );
    if (this.#reflector.getAllAndOverride<boolean | undefined>(PUBLIC_ROUTE, targets) === true)
      return true;
    if (this.#reflector.getAllAndOverride<boolean | undefined>(BEARER_ROUTE, targets) === true) {
      request.mcpAuth = await this.#tokens.authenticate(
        request.headers.authorization,
        request.clientIp,
      );
      return true;
    }
    const token = parseCookies(request.headers.cookie).get(AUTH.sessionCookie);
    const auth = await this.#sessions.authenticate(token);
    if (auth === undefined) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    request.auth = { user: auth.user, sessionId: auth.sessionId };
    if (own)
      await this.#brake(
        `rl:api-own:${auth.user.id}`,
        this.#config.limits.apiPerMinute * OWN_LIMITS_FACTOR,
      );
    else if (limited) await this.#brake(`rl:api:${auth.user.id}`, this.#config.limits.apiPerMinute);
    if (auth.refreshed)
      http.getResponse<FastifyReply>().header('set-cookie', this.#sessions.cookie(auth.token));
    return true;
  }
}
