// Routes for sharing canvases with people (FR-20, OQ-107, SEC-31). The owner's (groups, a
// canvas's people, a link's keys) and the viewer's (Shared with you), all behind a session.
import type { User } from '@dotpane/db';
import {
  CreateShareGroupRequestSchema,
  FrameQuerySchema,
  PutLinkKeysRequestSchema,
  PutPeopleShareRequestSchema,
  PutViewerKeysRequestSchema,
  ShareProxyRequestSchema,
  UpdateShareGroupRequestSchema,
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
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type * as z from 'zod';

import { CurrentUser, IdPipe } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { runtimeAnswer } from '../instances/instances.service.ts';
import { ShareTokenPipe } from './share-token.ts';
import { PeopleSharingService } from './people.service.ts';
import { SharesService } from './shares.service.ts';
import { ViewerService } from './viewer.service.ts';

/** FR-20.2: the owner's saved groups. */
@Controller('v1/groups')
export class GroupsController {
  readonly #people: PeopleSharingService;

  constructor(@Inject(PeopleSharingService) people: PeopleSharingService) {
    this.#people = people;
  }

  @Get()
  list(@CurrentUser() user: User) {
    return this.#people.groups(user);
  }

  /** OQ-116: which canvases each group sees. An answer of its own. */
  @Get('canvases')
  canvases(@CurrentUser() user: User) {
    return this.#people.groupCanvases(user);
  }

  @Post()
  @HttpCode(201)
  create(
    @CurrentUser() user: User,
    @Body(new ZodPipe(CreateShareGroupRequestSchema))
    body: z.infer<typeof CreateShareGroupRequestSchema>,
  ) {
    return this.#people.createGroup(user, body);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(UpdateShareGroupRequestSchema))
    body: z.infer<typeof UpdateShareGroupRequestSchema>,
  ) {
    return this.#people.updateGroup(user, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    await this.#people.deleteGroup(user, id);
  }
}

/** FR-20.1, FR-20.3: who a canvas is shared with, and whose keys a link's panes use. */
@Controller('v1/canvases')
export class CanvasPeopleController {
  readonly #people: PeopleSharingService;

  constructor(@Inject(PeopleSharingService) people: PeopleSharingService) {
    this.#people = people;
  }

  @Get(':id/people')
  people(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    return this.#people.people(user, id);
  }

  @Put(':id/people')
  put(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(PutPeopleShareRequestSchema))
    body: z.infer<typeof PutPeopleShareRequestSchema>,
  ) {
    return this.#people.putPeople(user, id, body);
  }

  @Delete(':id/people')
  @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    await this.#people.deletePeople(user, id);
  }

  @Get(':id/share/keys')
  linkKeys(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    return this.#people.linkKeys(user, id);
  }

  @Put(':id/share/keys')
  putLinkKeys(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(PutLinkKeysRequestSchema)) body: z.infer<typeof PutLinkKeysRequestSchema>,
  ) {
    return this.#people.putLinkKeys(user, id, body.keys);
  }
}

/** FR-20.4–FR-20.8: canvases shared with the signed-in user. */
@Controller('v1/shared')
export class SharedWithMeController {
  readonly #viewer: ViewerService;

  constructor(@Inject(ViewerService) viewer: ViewerService) {
    this.#viewer = viewer;
  }

  @Get()
  list(@CurrentUser() user: User) {
    return this.#viewer.list(user);
  }

  /** OQ-116: which of them wait for the viewer's keys. An answer of its own. */
  @Get('needs')
  needs(@CurrentUser() user: User) {
    return this.#viewer.needs(user);
  }

  @Get(':id')
  canvas(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    return this.#viewer.canvas(user, id);
  }

  /** FR-23.6: how the owner set extended views to open on the canvas shared with this viewer. */
  @Get(':id/view')
  view(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    return this.#viewer.view(user, id);
  }

  /** `?frame=1` adds what the pane's frame may load (SEC-32). */
  @Get(':id/instances/:instanceId/runtime')
  async runtime(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Param('instanceId', IdPipe) instanceId: string,
    @Query(new ZodPipe(FrameQuerySchema)) query: z.infer<typeof FrameQuerySchema>,
  ) {
    return runtimeAnswer(await this.#viewer.runtime(user, id, instanceId), query);
  }

  @Post(':id/proxy')
  @HttpCode(200)
  proxy(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(ShareProxyRequestSchema)) body: z.infer<typeof ShareProxyRequestSchema>,
    @Req() request: FastifyRequest,
  ) {
    return this.#viewer.proxy(user, id, body, request.id);
  }

  @Put(':id/keys')
  keys(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(PutViewerKeysRequestSchema)) body: z.infer<typeof PutViewerKeysRequestSchema>,
  ) {
    return this.#viewer.putKeys(user, id, body);
  }

  @Post(':id/leave')
  @HttpCode(204)
  async leave(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    await this.#viewer.leave(user, id);
  }
}

/** FR-20.4: a signed-in viewer joins a link on viewers' own keys. */
@Controller('v1/shares')
export class JoinLinkController {
  readonly #shares: SharesService;

  constructor(@Inject(SharesService) shares: SharesService) {
    this.#shares = shares;
  }

  @Post(':token/join')
  @HttpCode(200)
  join(
    @CurrentUser() user: User,
    @Param('token', ShareTokenPipe) token: string,
    @Req() request: FastifyRequest,
  ) {
    return this.#shares.join(user, token, request.clientIp);
  }
}
