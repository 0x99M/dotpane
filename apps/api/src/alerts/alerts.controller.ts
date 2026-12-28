import type { User } from '@dotpane/db';
import { CreateAlertRequestSchema, UpdateAlertSettingsRequestSchema } from '@dotpane/shared';
import { Body, Controller, Get, HttpCode, Inject, Patch, Post } from '@nestjs/common';
import type * as z from 'zod';

import { CurrentUser } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { AlertsService } from './alerts.service.ts';

/** FR-19: alerts from the user's own placed panes, and their history. */
@Controller('v1/alerts')
export class AlertsController {
  readonly #alerts: AlertsService;

  constructor(@Inject(AlertsService) alerts: AlertsService) {
    this.#alerts = alerts;
  }

  /** A pane's dash.alert. 200 with whether it was sent (a repeat isn't). */
  @Post()
  @HttpCode(200)
  create(
    @CurrentUser() user: User,
    @Body(new ZodPipe(CreateAlertRequestSchema)) body: z.infer<typeof CreateAlertRequestSchema>,
  ) {
    return this.#alerts.create(user, body);
  }

  @Get()
  list(@CurrentUser() user: User) {
    return this.#alerts.list(user);
  }

  /** OQ-116: how many alerts are new since the user last looked. */
  @Get('seen')
  seen(@CurrentUser() user: User) {
    return this.#alerts.seen(user);
  }

  /**
   * The user opened Settings → Alerts. Answers how things stood before, so the page can mark the
   * ones that were new, and from now none are.
   */
  @Post('seen')
  @HttpCode(200)
  markSeen(@CurrentUser() user: User) {
    return this.#alerts.markSeen(user);
  }

  /**
   * The email setting alerts had before FR-19.3 changed. A tab opened before the deploy may still
   * send it; it changes nothing and answers the list, where `email` is false. Removed in the
   * release after next.
   */
  @Patch('settings')
  settings(
    // Checked like any body, then ignored: alerts aren't emailed.
    @Body(new ZodPipe(UpdateAlertSettingsRequestSchema))
    _body: z.infer<typeof UpdateAlertSettingsRequestSchema>,
    @CurrentUser() user: User,
  ) {
    return this.#alerts.list(user);
  }
}
