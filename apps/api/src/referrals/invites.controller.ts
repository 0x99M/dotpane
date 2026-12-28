import type { User } from '@dotpane/db';
import type { InviteProgress, InvitesResponse } from '@dotpane/shared';
import { Controller, Get, Inject } from '@nestjs/common';

import { CurrentUser } from '../http/params.ts';
import { InvitesService } from './invites.service.ts';

/** Invite friends (FR-16.7, FR-16.8). Signed in; rate limited like every other read (SEC-19). */
@Controller('v1/invites')
export class InvitesController {
  readonly #invites: InvitesService;

  constructor(@Inject(InvitesService) invites: InvitesService) {
    this.#invites = invites;
  }

  @Get()
  invites(@CurrentUser() user: User): Promise<InvitesResponse> {
    return this.#invites.invites(user);
  }

  /** OQ-116: how far each invited person is toward counting. An answer of its own. */
  @Get('progress')
  progress(@CurrentUser() user: User): Promise<InviteProgress> {
    return this.#invites.progress(user);
  }
}
