import type { User } from '@dotpane/db';
import {
  CreateShareRequestSchema,
  FrameQuerySchema,
  ShareProxyRequestSchema,
  UpdateShareRequestSchema,
} from '@dotpane/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type * as z from 'zod';

import { Public } from '../auth/public.ts';
import { CurrentUser, IdPipe } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { runtimeAnswer } from '../instances/instances.service.ts';
import { ShareTokenPipe } from './share-token.ts';
import { SharesService } from './shares.service.ts';

/** FR-17.1: the owner's link for a canvas. */
@Controller('v1/canvases')
export class CanvasSharesController {
  readonly #shares: SharesService;

  constructor(@Inject(SharesService) shares: SharesService) {
    this.#shares = shares;
  }

  @Get(':id/share')
  state(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    return this.#shares.state(user, id);
  }

  /** A new link; any old one stops working. */
  @Post(':id/share')
  @HttpCode(201)
  create(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(CreateShareRequestSchema)) body: z.infer<typeof CreateShareRequestSchema>,
  ) {
    return this.#shares.create(user, id, body.blur, body.keys);
  }

  @Patch(':id/share')
  update(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(UpdateShareRequestSchema)) body: z.infer<typeof UpdateShareRequestSchema>,
  ) {
    return this.#shares.update(user, id, body.blur);
  }

  @Delete(':id/share')
  @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    await this.#shares.remove(user, id);
  }
}

/** FR-17.2, SEC-29: what anyone with a link can reach. */
@Public()
@Controller('v1/shares')
export class SharesPublicController {
  readonly #shares: SharesService;

  constructor(@Inject(SharesService) shares: SharesService) {
    this.#shares = shares;
  }

  @Get(':token')
  canvas(@Param('token', ShareTokenPipe) token: string, @Req() request: FastifyRequest) {
    return this.#shares.canvas(token, request.clientIp);
  }

  /** FR-23.6: how the owner set extended views to open; nothing else about the canvas. */
  @Get(':token/view')
  view(@Param('token', ShareTokenPipe) token: string, @Req() request: FastifyRequest) {
    return this.#shares.view(token, request.clientIp);
  }

  /** `?frame=1` adds what the pane's frame may load (SEC-32). */
  @Get(':token/instances/:id/runtime')
  async runtime(
    @Param('token', ShareTokenPipe) token: string,
    @Param('id', IdPipe) id: string,
    @Query(new ZodPipe(FrameQuerySchema)) query: z.infer<typeof FrameQuerySchema>,
    @Req() request: FastifyRequest,
  ) {
    return runtimeAnswer(await this.#shares.runtime(token, id, request.clientIp), query);
  }

  /** FR-20.4: whose keys the link's panes use; on viewers' own, the page asks them to sign in. */
  @Get(':token/keys')
  keys(@Param('token', ShareTokenPipe) token: string, @Req() request: FastifyRequest) {
    return this.#shares.keys(token, request.clientIp);
  }

  /** A viewer's dash.fetch: only a repeat of the owner's own GETs (FR-17.3). */
  @Post(':token/proxy')
  @HttpCode(200)
  proxy(
    @Param('token', ShareTokenPipe) token: string,
    @Body(new ZodPipe(ShareProxyRequestSchema)) body: z.infer<typeof ShareProxyRequestSchema>,
    @Req() request: FastifyRequest,
  ) {
    return this.#shares.proxy(token, body, request.id);
  }
}
