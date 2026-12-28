import type { User } from '@dotpane/db';
import type {
  UsageByPaneResponseSchema,
  UsageOnceResponseSchema,
  UsageResponseSchema,
} from '@dotpane/shared';
import { Controller, Get, Inject } from '@nestjs/common';
import type * as z from 'zod';

import { CurrentUser } from '../http/params.ts';
import { UsageService } from './usage.service.ts';

@Controller('v1/usage')
export class UsageController {
  readonly #usage: UsageService;

  constructor(@Inject(UsageService) usage: UsageService) {
    this.#usage = usage;
  }

  @Get()
  usage(@CurrentUser() user: User): Promise<z.infer<typeof UsageResponseSchema>> {
    return this.#usage.usage(user);
  }

  /** OQ-136: Free's calls made with a key, which are counted once. An answer of its own. */
  @Get('once')
  once(@CurrentUser() user: User): Promise<z.infer<typeof UsageOnceResponseSchema>> {
    return this.#usage.once(user);
  }

  /** OQ-116: which panes made the month's calls. An answer of its own. */
  @Get('panes')
  byPane(@CurrentUser() user: User): Promise<z.infer<typeof UsageByPaneResponseSchema>> {
    return this.#usage.byPane(user);
  }
}
