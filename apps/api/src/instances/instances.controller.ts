import type { User } from '@dotpane/db';
import {
  AcceptInstanceUpdateRequestSchema,
  FrameQuerySchema,
  PutBindingsRequestSchema,
  UpdateInstanceRequestSchema,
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
} from '@nestjs/common';
import type * as z from 'zod';

import { CurrentUser, IdPipe } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { InstancesService, runtimeAnswer } from './instances.service.ts';

@Controller('v1/instances')
export class InstancesController {
  readonly #instances: InstancesService;

  constructor(@Inject(InstancesService) instances: InstancesService) {
    this.#instances = instances;
  }

  @Patch(':id')
  update(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(UpdateInstanceRequestSchema))
    body: z.infer<typeof UpdateInstanceRequestSchema>,
  ) {
    return this.#instances.updateProps(user, id, body.props);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id', IdPipe) id: string): Promise<void> {
    await this.#instances.remove(user, id);
  }

  @Put(':id/bindings')
  bindings(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(PutBindingsRequestSchema)) body: z.infer<typeof PutBindingsRequestSchema>,
  ) {
    return this.#instances.setBindings(user, id, body.slots);
  }

  /** LR-59: the newer version waiting for a placement with keys, and what it adds. */
  @Get(':id/update')
  pendingUpdate(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    return this.#instances.pendingUpdate(user, id);
  }

  /** LR-59: run the version the user was shown. */
  @Post(':id/update')
  @HttpCode(200)
  acceptUpdate(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(AcceptInstanceUpdateRequestSchema))
    body: z.infer<typeof AcceptInstanceUpdateRequestSchema>,
  ) {
    return this.#instances.acceptUpdate(user, id, body.version);
  }

  /** `?frame=1` adds what the pane's frame may load (SEC-32). */
  @Get(':id/runtime')
  async runtime(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Query(new ZodPipe(FrameQuerySchema)) query: z.infer<typeof FrameQuerySchema>,
  ) {
    return runtimeAnswer(await this.#instances.runtime(user, id), query);
  }
}
