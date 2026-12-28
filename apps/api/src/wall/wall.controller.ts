import type { User } from '@dotpane/db';
import {
  type PutWallPaneRequest,
  PutWallPaneRequestSchema,
  WallHitRequestSchema,
  WallListQuerySchema,
  WallReportRequestSchema,
} from '@dotpane/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type * as z from 'zod';

import { Public } from '../auth/public.ts';
import { CurrentUser, IdPipe } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { WallGalleryService } from './wall-gallery.ts';
import { WallService } from './wall.service.ts';

/**
 * FR-21, SEC-35: the public canvas as anyone sees it, signed in or not: today's wall, the list,
 * and each public pane's approved code. Never a version that was not approved.
 */
@Public()
@Controller('v1/wall')
export class WallPublicController {
  readonly #wall: WallService;
  readonly #gallery: WallGalleryService;

  constructor(
    @Inject(WallService) wall: WallService,
    @Inject(WallGalleryService) gallery: WallGalleryService,
  ) {
    this.#wall = wall;
    this.#gallery = gallery;
  }

  /** OQ-161: the Gallery panes that fill a young wall's free places, in the day's order. */
  @Get('gallery')
  async gallery(@Req() request: FastifyRequest) {
    await this.#wall.publicRead(request.clientIp);
    return this.#gallery.today();
  }

  @Get('gallery/:slug/code')
  async galleryCode(@Param('slug') slug: string, @Req() request: FastifyRequest) {
    await this.#wall.codeRead(request.clientIp);
    return this.#gallery.code(slug);
  }

  @Get()
  async today(@Req() request: FastifyRequest) {
    await this.#wall.publicRead(request.clientIp);
    return this.#wall.today();
  }

  @Get('panes')
  async list(
    @Query(new ZodPipe(WallListQuerySchema)) query: z.infer<typeof WallListQuerySchema>,
    @Req() request: FastifyRequest,
  ) {
    await this.#wall.publicRead(request.clientIp);
    return this.#wall.list(query);
  }

  @Get('panes/:id')
  async pane(@Param('id', IdPipe) id: string, @Req() request: FastifyRequest) {
    await this.#wall.publicRead(request.clientIp);
    return this.#wall.pane(id);
  }

  @Get('panes/:id/code')
  async code(@Param('id', IdPipe) id: string, @Req() request: FastifyRequest) {
    await this.#wall.codeRead(request.clientIp);
    return this.#wall.code(id);
  }

  @Post('panes/:id/hit')
  @HttpCode(204)
  async hit(
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(WallHitRequestSchema)) body: z.infer<typeof WallHitRequestSchema>,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.#wall.hit(id, body.kind, request.clientIp);
  }

  @Post('panes/:id/report')
  @HttpCode(204)
  async report(
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(WallReportRequestSchema)) body: z.infer<typeof WallReportRequestSchema>,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.#wall.report(id, body.reason, request.clientIp);
  }
}

/** FR-21.1–21.3: the signed-in user's own pane on the public canvas. */
@Controller('v1/wall/mine')
export class WallController {
  readonly #wall: WallService;

  constructor(@Inject(WallService) wall: WallService) {
    this.#wall = wall;
  }

  @Get()
  mine(@CurrentUser() user: User) {
    return this.#wall.mine(user);
  }

  @Put()
  save(
    @CurrentUser() user: User,
    @Body(new ZodPipe(PutWallPaneRequestSchema)) body: PutWallPaneRequest,
  ) {
    return this.#wall.save(user, body);
  }

  @Post('send')
  @HttpCode(200)
  send(@CurrentUser() user: User) {
    return this.#wall.send(user);
  }

  @Post('withdraw')
  @HttpCode(200)
  withdraw(@CurrentUser() user: User) {
    return this.#wall.withdraw(user);
  }

  @Delete()
  @HttpCode(204)
  async remove(@CurrentUser() user: User): Promise<void> {
    await this.#wall.remove(user);
  }
}
