import type { User } from '@dotpane/db';
import { ProxyRequestSchema } from '@dotpane/shared';
import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type * as z from 'zod';

import { CurrentUser } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { ProxyService } from './proxy.service.ts';

@Controller('v1/proxy')
export class ProxyController {
  readonly #proxy: ProxyService;

  constructor(@Inject(ProxyService) proxy: ProxyService) {
    this.#proxy = proxy;
  }

  /** TDD §8: every dash.fetch. The upstream status is in the body; this call itself is 200. */
  @Post()
  @HttpCode(200)
  proxy(
    @CurrentUser() user: User,
    @Body(new ZodPipe(ProxyRequestSchema)) body: z.infer<typeof ProxyRequestSchema>,
    @Req() request: FastifyRequest,
  ) {
    return this.#proxy.proxy(user, body, request.id);
  }
}
