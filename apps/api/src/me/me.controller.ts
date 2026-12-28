import { DeleteMeRequestSchema, type MeResponseSchema } from '@dotpane/shared';
import { Body, Controller, Delete, Get, HttpCode, Inject, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type * as z from 'zod';

import { SessionService } from '../auth/session/session.service.ts';
import { BillingService } from '../billing/billing.service.ts';
import { normalizeEmail } from '../auth/sign-in.ts';
import { AppError } from '../http/problem.ts';
import type { AuthContext } from '../http/request-context.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { AccountService } from './account.service.ts';

function auth(request: FastifyRequest): AuthContext {
  if (request.auth === undefined) throw new AppError(401, 'UNAUTHENTICATED');
  return request.auth;
}

@Controller('v1/me')
export class MeController {
  readonly #account: AccountService;
  readonly #sessions: SessionService;
  readonly #billing: BillingService;

  constructor(
    @Inject(AccountService) account: AccountService,
    @Inject(SessionService) sessions: SessionService,
    @Inject(BillingService) billing: BillingService,
  ) {
    this.#account = account;
    this.#sessions = sessions;
    this.#billing = billing;
  }

  @Get()
  me(@Req() request: FastifyRequest): Promise<z.infer<typeof MeResponseSchema>> {
    return this.#account.me(auth(request).user);
  }

  /** FR-01.5: body `{confirm: "<email>"}`. */
  @Delete()
  @HttpCode(204)
  async deleteMe(
    @Body(new ZodPipe(DeleteMeRequestSchema)) body: z.infer<typeof DeleteMeRequestSchema>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const { user } = auth(request);
    if (normalizeEmail(body.confirm) !== user.email)
      throw new AppError(400, 'VALIDATION_FAILED', 'Type your email address to confirm.', {
        errors: [{ path: 'confirm', message: 'Does not match your email address' }],
      });
    // A live Paddle subscription is cancelled first; if that fails nothing is deleted (OQ-83).
    await this.#billing.cancelForDeletion(user);
    await this.#account.delete(user);
    void reply.header('set-cookie', this.#sessions.clearCookie());
  }
}
