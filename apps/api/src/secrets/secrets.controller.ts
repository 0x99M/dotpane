import type { User } from '@dotpane/db';
import {
  CreateSecretRequestSchema,
  DeleteSecretQuerySchema,
  UpdateSecretRequestSchema,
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

import { CurrentUser, IdPipe } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { SecretsService } from './secrets.service.ts';

@Controller('v1/secrets')
export class SecretsController {
  readonly #secrets: SecretsService;

  constructor(@Inject(SecretsService) secrets: SecretsService) {
    this.#secrets = secrets;
  }

  @Get()
  list(@CurrentUser() user: User) {
    return this.#secrets.list(user);
  }

  /** OQ-116. Declared before the routes with an id. */
  @Get('usages')
  usages(@CurrentUser() user: User) {
    return this.#secrets.usages(user);
  }

  @Get('services')
  services() {
    return this.#secrets.services();
  }

  @Post()
  create(
    @CurrentUser() user: User,
    @Body(new ZodPipe(CreateSecretRequestSchema)) body: z.infer<typeof CreateSecretRequestSchema>,
    @Req() request: FastifyRequest,
  ) {
    return this.#secrets.create(user, body, request.clientIp);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(UpdateSecretRequestSchema)) body: z.infer<typeof UpdateSecretRequestSchema>,
    @Req() request: FastifyRequest,
  ) {
    return this.#secrets.update(user, id, body, request.clientIp);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Query(new ZodPipe(DeleteSecretQuerySchema)) query: z.infer<typeof DeleteSecretQuerySchema>,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.#secrets.remove(user, id, query.confirm === 'true', request.clientIp);
  }
}
