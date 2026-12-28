// The operator desk's routes (FR-24, SEC-36). Every one needs a session, like any route that is
// not public, and then answers 404 unless the session's address is an operator's; all but the
// state, the unlock and the lock also need the desk to be open in that session (DeskService).
import {
  DeskApproveListingRequestSchema,
  DeskNoteRequestSchema,
  DeskUnlockRequestSchema,
} from '@dotpane/shared';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type * as z from 'zod';

import { IdPipe, VersionNumberPipe } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { DeskService } from './desk.service.ts';

type Note = z.infer<typeof DeskNoteRequestSchema>;

@Controller('v1/desk')
export class DeskController {
  readonly #desk: DeskService;

  constructor(@Inject(DeskService) desk: DeskService) {
    this.#desk = desk;
  }

  @Get()
  state(@Req() request: FastifyRequest) {
    return this.#desk.state(request.auth);
  }

  @Post('unlock')
  @HttpCode(200)
  unlock(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(DeskUnlockRequestSchema)) body: z.infer<typeof DeskUnlockRequestSchema>,
  ) {
    return this.#desk.unlock(request.auth, body.code, request.clientIp);
  }

  @Post('lock')
  @HttpCode(200)
  lock(@Req() request: FastifyRequest) {
    return this.#desk.lock(request.auth);
  }

  // --- the public canvas ---------------------------------------------------------------------
  @Get('wall')
  wallQueue(@Req() request: FastifyRequest) {
    return this.#desk.wallQueue(request.auth);
  }

  @Post('wall/redraw')
  @HttpCode(200)
  wallRedraw(@Req() request: FastifyRequest) {
    return this.#desk.wallRedraw(request.auth);
  }

  @Get('wall/:id')
  wallPane(@Req() request: FastifyRequest, @Param('id', IdPipe) id: string) {
    return this.#desk.wallPane(request.auth, id);
  }

  @Post('wall/:id/approve')
  @HttpCode(200)
  wallApprove(@Req() request: FastifyRequest, @Param('id', IdPipe) id: string) {
    return this.#desk.wallApprove(request.auth, id);
  }

  @Post('wall/:id/reject')
  @HttpCode(200)
  wallReject(
    @Req() request: FastifyRequest,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(DeskNoteRequestSchema)) body: Note,
  ) {
    return this.#desk.wallReject(request.auth, id, body.note);
  }

  @Post('wall/:id/remove')
  @HttpCode(200)
  wallRemove(
    @Req() request: FastifyRequest,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(DeskNoteRequestSchema)) body: Note,
  ) {
    return this.#desk.wallRemove(request.auth, id, body.note);
  }

  // --- the Marketplace -----------------------------------------------------------------------
  @Get('market')
  marketQueue(@Req() request: FastifyRequest) {
    return this.#desk.marketQueue(request.auth);
  }

  @Get('market/:id/versions/:number')
  marketVersion(
    @Req() request: FastifyRequest,
    @Param('id', IdPipe) id: string,
    @Param('number', VersionNumberPipe) number: number,
  ) {
    return this.#desk.marketVersion(request.auth, id, number);
  }

  @Post('market/:id/approve')
  @HttpCode(200)
  marketApprove(
    @Req() request: FastifyRequest,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(DeskApproveListingRequestSchema))
    body: z.infer<typeof DeskApproveListingRequestSchema>,
  ) {
    return this.#desk.marketApprove(request.auth, id, body.version);
  }

  @Post('market/:id/remove')
  @HttpCode(200)
  marketRemove(@Req() request: FastifyRequest, @Param('id', IdPipe) id: string) {
    return this.#desk.marketRemove(request.auth, id);
  }

  @Post('market/:id/block')
  @HttpCode(200)
  marketBlock(@Req() request: FastifyRequest, @Param('id', IdPipe) id: string) {
    return this.#desk.marketBlock(request.auth, id);
  }

  // --- reports and the log -------------------------------------------------------------------
  @Get('reports')
  reports(@Req() request: FastifyRequest) {
    return this.#desk.reports(request.auth);
  }

  @Get('log')
  log(@Req() request: FastifyRequest) {
    return this.#desk.log(request.auth);
  }
}
