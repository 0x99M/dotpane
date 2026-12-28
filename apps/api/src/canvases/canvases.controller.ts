import type { User } from '@dotpane/db';
import {
  CreateCanvasRequestSchema,
  CreateInstanceRequestSchema,
  PutCanvasViewRequestSchema,
  PutLayoutRequestSchema,
  UpdateCanvasRequestSchema,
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
} from '@nestjs/common';
import type * as z from 'zod';

import { CurrentUser, IdPipe } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { InstancesService } from '../instances/instances.service.ts';
import { CanvasesService } from './canvases.service.ts';

@Controller('v1/canvases')
export class CanvasesController {
  readonly #canvases: CanvasesService;
  readonly #instances: InstancesService;

  constructor(
    @Inject(CanvasesService) canvases: CanvasesService,
    @Inject(InstancesService) instances: InstancesService,
  ) {
    this.#canvases = canvases;
    this.#instances = instances;
  }

  @Get()
  list(@CurrentUser() user: User) {
    return this.#canvases.list(user);
  }

  @Post()
  create(
    @CurrentUser() user: User,
    @Body(new ZodPipe(CreateCanvasRequestSchema)) body: z.infer<typeof CreateCanvasRequestSchema>,
  ) {
    return this.#canvases.create(user, body);
  }

  @Get(':id')
  get(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    return this.#canvases.detail(user, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(UpdateCanvasRequestSchema)) body: z.infer<typeof UpdateCanvasRequestSchema>,
  ) {
    return this.#canvases.update(user, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id', IdPipe) id: string): Promise<void> {
    await this.#canvases.remove(user, id);
  }

  @Put(':id/layout')
  layout(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(PutLayoutRequestSchema)) body: z.infer<typeof PutLayoutRequestSchema>,
  ) {
    return this.#canvases.putLayout(user, id, body);
  }

  /** FR-23.2, FR-23.3: an answer of its own, so the canvas's answer keeps its shape. */
  @Get(':id/view')
  view(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    return this.#canvases.view(user, id);
  }

  @Put(':id/view')
  setView(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(PutCanvasViewRequestSchema))
    body: z.infer<typeof PutCanvasViewRequestSchema>,
  ) {
    return this.#canvases.setView(user, id, body);
  }

  @Post(':id/instances')
  addInstance(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(CreateInstanceRequestSchema))
    body: z.infer<typeof CreateInstanceRequestSchema>,
  ) {
    return this.#instances.create(user, id, body);
  }
}
