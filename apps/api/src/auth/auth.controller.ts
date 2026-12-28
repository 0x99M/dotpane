// TDD §5.2 auth routes. Redirect targets are paths on the app origin (the browser reaches the api
// through web's /api rewrite).
import {
  AUTH,
  type AuthProvidersResponse,
  type MagicLinkPeekResponseSchema,
  MagicLinkRequestSchema,
  MagicLinkCodeSchema,
  MagicLinkTokenSchema,
  MagicLinkVerifySchema,
} from '@dotpane/shared';
import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type * as z from 'zod';

import { parseCookies, serializeCookie } from '../http/cookies.ts';
import { AppError } from '../http/problem.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { enforce, type RateLimiter } from '../ratelimit/rate-limiter.ts';
import { RATE_LIMITER } from '../tokens.ts';
import { GithubService } from './github/github.service.ts';
import { OAUTH_COOKIE, OAUTH_COOKIE_TTL_SECONDS } from './github/oauth-state.ts';
import { MAGIC_LINK_PAGE, MagicLinkService } from './magic-link/magic-link.service.ts';
import { Public } from './public.ts';
import { SESSION_TOKEN_RE, type SessionMeta, SessionService } from './session/session.service.ts';
import { AuthAuditService } from './auth-audit.service.ts';
import { AFTER_LOGIN, referralCode, signInError } from './sign-in.ts';

const linkInvalid = () =>
  new AppError(400, 'MAGIC_LINK_INVALID', 'This sign-in link is invalid or has expired.');

function meta(request: FastifyRequest): SessionMeta {
  const ua = request.headers['user-agent'];
  return { ip: request.clientIp, userAgent: typeof ua === 'string' ? ua : null };
}

@Controller('v1/auth')
export class AuthController {
  readonly #magic: MagicLinkService;
  readonly #github: GithubService;
  readonly #sessions: SessionService;
  readonly #audit: AuthAuditService;
  readonly #limiter: RateLimiter;

  constructor(
    @Inject(MagicLinkService) magic: MagicLinkService,
    @Inject(GithubService) github: GithubService,
    @Inject(SessionService) sessions: SessionService,
    @Inject(AuthAuditService) audit: AuthAuditService,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
  ) {
    this.#magic = magic;
    this.#github = github;
    this.#sessions = sessions;
    this.#audit = audit;
    this.#limiter = limiter;
  }

  /** Always 202 with the same body (OQ-01, TC-AU-006). */
  @Public()
  @Post('magic-link')
  @HttpCode(202)
  async requestMagicLink(
    @Body(new ZodPipe(MagicLinkRequestSchema)) body: z.infer<typeof MagicLinkRequestSchema>,
    @Req() request: FastifyRequest,
  ): Promise<Record<string, never>> {
    await this.#magic.request(body.email, request.clientIp);
    return {};
  }

  /**
   * Links emailed before LR-74 pointed here. A GET never signs in any more (a mail scanner, a
   * redirect or a link on another site would use the link up or swap the browser's account): it
   * only sends the browser to the page that asks first.
   */
  @Public()
  @Get('magic-link/verify')
  openMagicLink(@Query('token') token: unknown, @Res() reply: FastifyReply): void {
    if (typeof token !== 'string' || !SESSION_TOKEN_RE.test(token)) {
      void reply.redirect(signInError('link_invalid'), 302);
      return;
    }
    void reply
      .header('referrer-policy', 'no-referrer')
      .redirect(`${MAGIC_LINK_PAGE}#${token}`, 302);
  }

  /** LR-74: which account a link signs in to, for the page to say before the click. */
  @Public()
  @Post('magic-link/peek')
  @HttpCode(200)
  async peekMagicLink(
    @Body(new ZodPipe(MagicLinkTokenSchema)) body: z.infer<typeof MagicLinkTokenSchema>,
    @Req() request: FastifyRequest,
  ): Promise<z.infer<typeof MagicLinkPeekResponseSchema>> {
    await enforce(() =>
      this.#limiter.fixedWindow(`rl:magic-peek:${request.clientIp ?? 'unknown'}`, 60, 60_000),
    );
    const email = await this.#magic.peek(body.token);
    if (email === undefined) throw linkInvalid();
    // LR-36: a new account's page says whose invite link this browser followed.
    const invitedBy = await this.#magic.invitedBy(
      email,
      referralCode(parseCookies(request.headers.cookie)),
    );
    return invitedBy === undefined ? { email } : { email, invitedBy };
  }

  /**
   * LR-74: signs in with an emailed link, on the click of the page that named the account. A
   * POST with the app's CSRF headers (SEC-13), so no other site, scanner or redirect can do it.
   */
  @Public()
  @Post('magic-link/verify')
  @HttpCode(200)
  async verifyMagicLink(
    @Body(new ZodPipe(MagicLinkVerifySchema)) body: z.infer<typeof MagicLinkVerifySchema>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Record<string, never>> {
    const cookies = parseCookies(request.headers.cookie);
    const result = await this.#magic.verify(
      body.token,
      meta(request),
      cookies.get(AUTH.sessionCookie),
      // LR-36: "Not invited by them" records no inviter.
      body.invite === false ? undefined : referralCode(cookies),
    );
    if (!result.ok) {
      if (result.error === 'invite_required')
        throw new AppError(403, 'INVITE_REQUIRED', 'Dotpane is invite-only for now.');
      throw linkInvalid();
    }
    void reply.header('set-cookie', this.#sessions.cookie(result.token));
    return {};
  }

  /**
   * OQ-115: signs in with the code from the email, typed on the sign-in page (another device than
   * the one the email is open on). Same answers as the link; the code's tries are limited.
   */
  @Public()
  @Post('magic-link/code')
  @HttpCode(200)
  async verifyMagicCode(
    @Body(new ZodPipe(MagicLinkCodeSchema)) body: z.infer<typeof MagicLinkCodeSchema>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Record<string, never>> {
    const cookies = parseCookies(request.headers.cookie);
    const result = await this.#magic.verifyCode(
      body.email,
      body.code,
      meta(request),
      cookies.get(AUTH.sessionCookie),
      body.invite === false ? undefined : referralCode(cookies),
    );
    if (!result.ok) {
      if (result.error === 'invite_required')
        throw new AppError(403, 'INVITE_REQUIRED', 'Dotpane is invite-only for now.');
      throw new AppError(
        400,
        'MAGIC_LINK_INVALID',
        'That code isn’t right, or it has expired. Check the newest email, or ask for a new one.',
      );
    }
    void reply.header('set-cookie', this.#sessions.cookie(result.token));
    return {};
  }

  /** The sign-in page shows "Continue with GitHub" only when this says so (OQ-85). */
  @Public()
  @Get('providers')
  providers(): AuthProvidersResponse {
    return { github: this.#github.enabled };
  }

  @Public()
  @Get('github/start')
  githubStart(@Res() reply: FastifyReply): void {
    const started = this.#github.start();
    if (started === undefined) {
      void reply.redirect(signInError('oauth_failed'), 302);
      return;
    }
    void reply
      .header(
        'set-cookie',
        serializeCookie(OAUTH_COOKIE, started.sealed, { maxAgeSeconds: OAUTH_COOKIE_TTL_SECONDS }),
      )
      .redirect(started.url.toString(), 302);
  }

  @Public()
  @Get('github/callback')
  async githubCallback(
    @Query() query: Record<string, unknown>,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const cookies = parseCookies(request.headers.cookie);
    const result = await this.#github.callback(
      { code: query['code'], state: query['state'] },
      cookies.get(OAUTH_COOKIE),
      meta(request),
      cookies.get(AUTH.sessionCookie),
      referralCode(cookies),
    );
    // The state cookie is single use either way.
    const clear = serializeCookie(OAUTH_COOKIE, '', { maxAgeSeconds: 0 });
    if (!result.ok) {
      void reply.header('set-cookie', clear).redirect(signInError(result.error), 302);
      return;
    }
    void reply
      .header('set-cookie', [clear, this.#sessions.cookie(result.token)])
      .redirect(AFTER_LOGIN, 302);
  }

  /** Public so a stale cookie can still be cleared; deletes the server-side session (TC-AU-020). */
  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const token = parseCookies(request.headers.cookie).get(AUTH.sessionCookie);
    const userId = await this.#sessions.revoke(token);
    if (userId !== undefined) await this.#audit.logout(userId, request.clientIp);
    void reply.header('set-cookie', this.#sessions.clearCookie());
  }
}
