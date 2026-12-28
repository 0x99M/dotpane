// Alerts from panes (FR-19, OQ-105). A placed pane's dash.alert reaches POST /v1/alerts through
// the owner's own session (never from a read-only link, whose transport has no alert route). It is
// kept for the owner's Alerts in Account, and the app shows a browser notification; Dotpane sends
// no email or message of its own (a pane that should reach a phone or a team calls the user's own
// channel with dash.fetch and their key). Pane code is hostile: the text is plain, short and
// one-line where it must be (AlertParamsSchema), and a Marketplace pane, whose code is a seller's,
// can't send one. Limits: ALERTS.perHourPerInstance per placement, and a repeat of the same key
// within ALERTS.repeatSeconds is not sent.
import { sha256Hex } from '@dotpane/crypto';
import {
  alertsSeen,
  type Db,
  insertAlert,
  latestAlerts,
  markAlertsSeen,
  type Repositories,
  type User,
} from '@dotpane/db';
import {
  ALERTS,
  type AlertsResponseSchema,
  type AlertsSeenResponseSchema,
  type CreateAlertRequestSchema,
  type CreateAlertResponseSchema,
  isMarketplaceCopy,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type * as z from 'zod';

import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import {
  enforce,
  type RateLimiter,
  rateLimited,
  UNAVAILABLE_RETRY_SECONDS,
} from '../ratelimit/rate-limiter.ts';
import { DB, RATE_LIMITER, REDIS, REPOS } from '../tokens.ts';

const HOUR_MS = 60 * 60 * 1000;

export const alertRateKey = (instanceId: string) => `rl:alert:${instanceId}`;
export const alertRepeatKey = (instanceId: string, key: string) =>
  `alert:key:${instanceId}:${sha256Hex(key)}`;

@Injectable()
export class AlertsService {
  readonly #db: Db;
  readonly #repos: Repositories;
  readonly #redis: Redis;
  readonly #limiter: RateLimiter;

  constructor(
    @Inject(DB) db: Db,
    @Inject(REPOS) repos: Repositories,
    @Inject(REDIS) redis: Redis,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
  ) {
    this.#db = db;
    this.#repos = repos;
    this.#redis = redis;
    this.#limiter = limiter;
  }

  async create(
    user: User,
    body: z.infer<typeof CreateAlertRequestSchema>,
  ): Promise<z.infer<typeof CreateAlertResponseSchema>> {
    const row = await this.#repos.instances.get(user.id, body.instanceId);
    if (row === undefined) throw notFound();
    // Also when its listing is gone with its seller's account: the code is still a seller's.
    if (isMarketplaceCopy(row.pane))
      throw new AppError(403, 'FORBIDDEN', 'Panes from the Marketplace can’t send alerts.');
    await enforce(() =>
      this.#limiter.slidingWindow(`rl:alert-user:${user.id}`, ALERTS.perHourPerUser, HOUR_MS),
    );
    await enforce(() =>
      this.#limiter.slidingWindow(
        alertRateKey(body.instanceId),
        ALERTS.perHourPerInstance,
        HOUR_MS,
      ),
    );
    // A repeat of the same key within the window is not sent (fails closed without Redis).
    if (body.key !== undefined) {
      let first: string | null;
      try {
        first = await this.#redis.set(
          alertRepeatKey(body.instanceId, body.key),
          '1',
          'EX',
          ALERTS.repeatSeconds,
          'NX',
        );
      } catch {
        throw rateLimited(UNAVAILABLE_RETRY_SECONDS);
      }
      if (first === null) return { sent: false, emailed: false };
    }
    await insertAlert(this.#db, {
      userId: user.id,
      instanceId: row.instance.id,
      canvasId: row.canvas.id,
      paneName: row.pane.name,
      canvasName: row.canvas.name,
      title: body.title,
      body: body.body ?? '',
    });
    return { sent: true, emailed: false };
  }

  async list(user: User): Promise<z.infer<typeof AlertsResponseSchema>> {
    const rows = await latestAlerts(this.#db, user.id, ALERTS.listLimit);
    return {
      email: false,
      alerts: rows.map((a) => ({
        id: a.id,
        paneName: a.paneName,
        canvasName: a.canvasName,
        canvasId: a.canvasId,
        title: a.title,
        body: a.body,
        emailed: a.emailed,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  /** OQ-116: when the user last looked at their alerts, and how many came since. */
  async seen(user: User): Promise<z.infer<typeof AlertsSeenResponseSchema>> {
    const state = await alertsSeen(this.#db, user.id, ALERTS.listLimit);
    return { ...state, seenAt: state.seenAt?.toISOString() ?? null };
  }

  /** The user opened their alerts: none are new now. Answers how things stood before. */
  async markSeen(user: User): Promise<z.infer<typeof AlertsSeenResponseSchema>> {
    const before = await this.seen(user);
    await markAlertsSeen(this.#db, user.id);
    return before;
  }
}
