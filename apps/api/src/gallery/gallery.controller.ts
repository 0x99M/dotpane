import type { User } from '@dotpane/db';
import { UseGalleryPaneRequestSchema } from '@dotpane/shared';
import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import type * as z from 'zod';

import { CurrentUser } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { GalleryService } from './gallery.service.ts';

/** FR-13. Signed-in users only, like every route outside auth and health. */
@Controller('v1/gallery')
export class GalleryController {
  readonly #gallery: GalleryService;

  constructor(@Inject(GalleryService) gallery: GalleryService) {
    this.#gallery = gallery;
  }

  @Get()
  list(@CurrentUser() user: User) {
    return this.#gallery.list(user);
  }

  @Get(':slug')
  get(@CurrentUser() user: User, @Param('slug') slug: string) {
    return this.#gallery.get(user, slug);
  }

  @Post(':slug/use')
  use(
    @CurrentUser() user: User,
    @Param('slug') slug: string,
    @Body(new ZodPipe(UseGalleryPaneRequestSchema))
    body: z.infer<typeof UseGalleryPaneRequestSchema>,
  ) {
    return this.#gallery.use(user, slug, body);
  }
}
