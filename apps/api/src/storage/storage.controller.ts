import type { User } from '@dotpane/db';
import { PutStorageRequestSchema } from '@dotpane/shared';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Put } from '@nestjs/common';
import type * as z from 'zod';

import { CurrentUser, IdPipe, StorageKeyPipe } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { StorageService } from './storage.service.ts';

@Controller('v1/instances/:id/storage')
export class StorageController {
  readonly #storage: StorageService;

  constructor(@Inject(StorageService) storage: StorageService) {
    this.#storage = storage;
  }

  @Get()
  keys(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    return this.#storage.keys(user, id);
  }

  @Get(':key')
  get(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Param('key', StorageKeyPipe) key: string,
  ) {
    return this.#storage.get(user, id, key);
  }

  @Put(':key')
  @HttpCode(204)
  async set(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Param('key', StorageKeyPipe) key: string,
    @Body(new ZodPipe(PutStorageRequestSchema)) body: z.infer<typeof PutStorageRequestSchema>,
  ): Promise<void> {
    await this.#storage.set(user, id, key, body.value);
  }

  @Delete(':key')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Param('key', StorageKeyPipe) key: string,
  ): Promise<void> {
    await this.#storage.remove(user, id, key);
  }
}
