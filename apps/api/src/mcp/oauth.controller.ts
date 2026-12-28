// OAuth for agents (FR-14.6, SEC-25). Two kinds of routes:
// - Public, for MCP clients and never with a session: the discovery documents, registration,
//   token and revocation. They answer in OAuth's own JSON (RFC 6749 §5.2), not problem+json,
//   and the onRequest hook exempts their POSTs from the CSRF check (SEC-13), since a cookie is
//   never read on them.
// - Session routes for the consent page and Account, CSRF-checked like every other.
import type { User } from '@dotpane/db';
import { AuthorizeDecisionRequestSchema, AuthorizeParamsSchema } from '@dotpane/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type * as z from 'zod';

import { Public } from '../auth/public.ts';
import { CurrentUser, IdPipe } from '../http/params.ts';
import { jsonInputProblem, ZodPipe } from '../http/zod-pipe.ts';
import { OAuthError, OAuthService } from './oauth.service.ts';

const NO_STORE = { 'cache-control': 'no-store', pragma: 'no-cache' };

async function oauthReply(
  reply: FastifyReply,
  status: number,
  run: () => Promise<unknown>,
  input?: unknown,
): Promise<void> {
  try {
    // LR-63: the check every other body gets (no NUL, no deep nesting): a NUL in client_id was a
    // 500 with the value in the error line.
    const problem = input === undefined ? null : jsonInputProblem(input);
    if (problem !== null) throw new OAuthError(400, 'invalid_request', problem);
    const body = await run();
    void reply.status(status).headers(NO_STORE).header('content-type', 'application/json');
    void reply.send(JSON.stringify(body ?? {}));
  } catch (e) {
    if (!(e instanceof OAuthError)) throw e; // rate limits and the rest: problem+json
    void reply
      .status(e.status)
      .headers(NO_STORE)
      .header('content-type', 'application/json')
      .send(JSON.stringify({ error: e.error, error_description: e.message }));
  }
}

const formOf = (body: unknown): Record<string, unknown> =>
  typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};

@Controller()
@Public()
export class OAuthPublicController {
  readonly #oauth: OAuthService;
  constructor(@Inject(OAuthService) oauth: OAuthService) {
    this.#oauth = oauth;
  }

  /** RFC 9728, at the MCP server's own path and at the root (clients try both). */
  @Get('.well-known/oauth-protected-resource/api/v1/mcp')
  resourceMetadata() {
    return this.#oauth.protectedResourceMetadata();
  }

  @Get('.well-known/oauth-protected-resource')
  resourceMetadataRoot() {
    return this.#oauth.protectedResourceMetadata();
  }

  /** RFC 8414 (the issuer has no path, so this is the only location). */
  @Get('.well-known/oauth-authorization-server')
  serverMetadata() {
    return this.#oauth.authorizationServerMetadata();
  }

  @Post('v1/oauth/register')
  async register(
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
    @Body() body: unknown,
  ): Promise<void> {
    await oauthReply(reply, 201, () => this.#oauth.register(body, request.clientIp), body);
  }

  @Post('v1/oauth/token')
  async token(
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
    @Body() body: unknown,
  ): Promise<void> {
    await oauthReply(reply, 200, () => this.#oauth.token(formOf(body), request.clientIp), body);
  }

  @Post('v1/oauth/revoke')
  async revoke(
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
    @Body() body: unknown,
  ): Promise<void> {
    await oauthReply(
      reply,
      200,
      async () => {
        await this.#oauth.revoke(formOf(body), request.clientIp);
        return {};
      },
      body,
    );
  }
}

@Controller('v1/oauth')
export class OAuthUserController {
  readonly #oauth: OAuthService;
  constructor(@Inject(OAuthService) oauth: OAuthService) {
    this.#oauth = oauth;
  }

  /** What the consent page shows for these parameters (or where to send the browser). */
  @Get('authorize/request')
  describe(
    @CurrentUser() user: User,
    @Query(new ZodPipe(AuthorizeParamsSchema)) params: z.infer<typeof AuthorizeParamsSchema>,
  ) {
    return this.#oauth.describe(user, params);
  }

  @Post('authorize')
  @HttpCode(200)
  decide(
    @CurrentUser() user: User,
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(AuthorizeDecisionRequestSchema))
    body: z.infer<typeof AuthorizeDecisionRequestSchema>,
  ) {
    return this.#oauth.decide(user, body.params, body.decision, body.access, request.clientIp);
  }

  @Get('grants')
  grants(@CurrentUser() user: User) {
    return this.#oauth.grants(user);
  }

  @Delete('grants/:id')
  @HttpCode(204)
  async disconnect(
    @CurrentUser() user: User,
    @Req() request: FastifyRequest,
    @Param('id', IdPipe) id: string,
  ): Promise<void> {
    await this.#oauth.disconnect(user, id, request.clientIp);
  }
}
