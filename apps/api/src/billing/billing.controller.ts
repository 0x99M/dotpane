import type { User } from '@dotpane/db';
import {
  type BillingResponse,
  ChangePlanRequestSchema,
  StartCheckoutRequestSchema,
} from '@dotpane/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type * as z from 'zod';

import { Public } from '../auth/public.ts';
import { CurrentUser } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { BillingService } from './billing.service.ts';

@Controller('v1/billing')
export class BillingController {
  readonly #billing: BillingService;

  constructor(@Inject(BillingService) billing: BillingService) {
    this.#billing = billing;
  }

  @Get()
  status(@CurrentUser() user: User): Promise<BillingResponse> {
    return this.#billing.status(user);
  }

  @Post('checkout')
  @HttpCode(200)
  checkout(
    @CurrentUser() user: User,
    @Body(new ZodPipe(StartCheckoutRequestSchema)) body: z.infer<typeof StartCheckoutRequestSchema>,
  ): Promise<{ url: string }> {
    return this.#billing.checkout(user, body.plan, body.period);
  }

  /** FR-12.6: switch a live subscription between Pro and Max. */
  @Post('plan')
  @HttpCode(200)
  changePlan(
    @CurrentUser() user: User,
    @Body(new ZodPipe(ChangePlanRequestSchema)) body: z.infer<typeof ChangePlanRequestSchema>,
  ): Promise<BillingResponse> {
    return this.#billing.changePlan(user, body.plan);
  }

  @Post('portal')
  @HttpCode(200)
  portal(@CurrentUser() user: User): Promise<{ url: string }> {
    return this.#billing.portal(user);
  }

  /**
   * Paddle's notifications (OQ-83). No session and no CSRF headers: Paddle's signature over the
   * raw body is the authentication (the SEC-13 exception in app.ts covers this path only).
   */
  @Public()
  @Post('paddle/webhook')
  @HttpCode(200)
  async webhook(@Req() request: RawBodyRequest<FastifyRequest>): Promise<Record<string, never>> {
    await this.#billing.webhook(request.rawBody, request.headers['paddle-signature']);
    return {};
  }
}
