// MCP access tokens in Account (FR-14.2): session routes, CSRF-checked like every other.
import type { User } from '@dotpane/db';
import { CreateAccessTokenRequestSchema } from '@dotpane/shared';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type * as z from 'zod';

import { CurrentUser, IdPipe } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { AccessTokensService } from './access-tokens.service.ts';

@Controller('v1/tokens')
export class AccessTokensController {
  readonly #tokens: AccessTokensService;

  constructor(@Inject(AccessTokensService) tokens: AccessTokensService) {
    this.#tokens = tokens;
  }

  @Get()
  list(@CurrentUser() user: User) {
    return this.#tokens.list(user);
  }

  /** The user's latest MCP calls and token changes (FR-14.5). */
  @Get('activity')
  activity(@CurrentUser() user: User) {
    return this.#tokens.activity(user);
  }

  @Post()
  create(
    @CurrentUser() user: User,
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(CreateAccessTokenRequestSchema))
    body: z.infer<typeof CreateAccessTokenRequestSchema>,
  ) {
    return this.#tokens.create(user, body, request.clientIp);
  }

  @Delete(':id')
  @HttpCode(204)
  async revoke(
    @CurrentUser() user: User,
    @Req() request: FastifyRequest,
    @Param('id', IdPipe) id: string,
  ): Promise<void> {
    await this.#tokens.revoke(user, id, request.clientIp);
  }
}
