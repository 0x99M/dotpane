// GET /usage (TDD §5.2, FR-10.1): this month's calls and cache hits (UTC months, OQ-41) and the
// last 50 proxy calls with templated URLs (SEC-05). Counters come from Redis like GET /me, with
// the hourly rollup as the fallback when Redis is down.
import {
  type Db,
  type Repositories,
  USAGE_ONCE,
  type User,
  usageForMonth,
  usageTotalsForMonth,
} from '@dotpane/db';
import {
  ERROR_CODES,
  type ErrorCode,
  FREE_ONCE,
  type UsageByPaneResponseSchema,
  type UsageOnceResponseSchema,
  type UsageResponseSchema,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type * as z from 'zod';

import { BillingService } from '../billing/billing.service.ts';
import type { Clock } from '../clock.ts';
import { utcMonth } from '../me/account.service.ts';
import { CLOCK, DB, REDIS, REPOS } from '../tokens.ts';

export const RECENT_CALLS = 50;
/** Panes in "Which panes use them", and how long that answer is kept: it reads the month's log. */
export const BUSIEST_PANES = 20;
const BY_PANE_TTL_SECONDS = 300;

const toErrorCode = (code: string | null): ErrorCode | null =>
  code !== null && (ERROR_CODES as readonly string[]).includes(code) ? (code as ErrorCode) : null;

@Injectable()
export class UsageService {
  readonly #db: Db;
  readonly #repos: Repositories;
  readonly #redis: Redis;
  readonly #clock: Clock;
  readonly #billing: BillingService;

  constructor(
    @Inject(DB) db: Db,
    @Inject(REPOS) repos: Repositories,
    @Inject(REDIS) redis: Redis,
    @Inject(CLOCK) clock: Clock,
    @Inject(BillingService) billing: BillingService,
  ) {
    this.#billing = billing;
    this.#db = db;
    this.#repos = repos;
    this.#redis = redis;
    this.#clock = clock;
  }

  async usage(user: User): Promise<z.infer<typeof UsageResponseSchema>> {
    const month = utcMonth(this.#clock.now());
    let totals: { proxyCalls: number; cacheHits: number };
    try {
      const [calls, hits] = await this.#redis.mget(
        `usage:${user.id}:${month.compact}`,
        `usage-hits:${user.id}:${month.compact}`,
      );
      totals = { proxyCalls: Number(calls ?? 0), cacheHits: Number(hits ?? 0) };
    } catch {
      // Redis down: the last hourly rollup.
      totals = await usageTotalsForMonth(this.#db, user.id, month.firstDay);
    }
    const recent = await this.#repos.proxyLogs.recent(user.id, RECENT_CALLS);
    return {
      month: month.dashed,
      ...totals,
      limit: (await this.#billing.limits(user)).limits.proxyMonthly,
      recent: recent.map((row) => ({
        at: row.at.toISOString(),
        paneName: row.paneName,
        method: row.method as z.infer<typeof UsageResponseSchema>['recent'][number]['method'],
        host: row.host,
        urlTemplate: row.urlTemplate,
        status: row.status,
        errorCode: toErrorCode(row.errorCode),
        durationMs: row.durationMs,
        cacheHit: row.cacheHit,
      })),
    };
  }

  /**
   * OQ-136: how many of the calls Free gets once are used. The proxy's own counter, with the
   * hourly rollup's row when Redis is down, like the month's.
   */
  async once(user: User): Promise<z.infer<typeof UsageOnceResponseSchema>> {
    if ((await this.#billing.plan(user)) !== 'free') return { callsWithKeys: null };
    let used: number;
    try {
      used = Number((await this.#redis.get(`usage:${user.id}:${USAGE_ONCE.compact}`)) ?? 0);
    } catch {
      used = await usageForMonth(this.#db, user.id, USAGE_ONCE.firstDay);
    }
    return { callsWithKeys: { used, limit: FREE_ONCE.callsWithKeys } };
  }

  /** OQ-116 (screen 15): this month's calls by pane. Counted from the log, and kept five minutes. */
  async byPane(user: User): Promise<z.infer<typeof UsageByPaneResponseSchema>> {
    const month = utcMonth(this.#clock.now());
    const key = `usage-panes:${user.id}:${month.compact}`;
    try {
      const kept = await this.#redis.get(key);
      if (kept !== null) return JSON.parse(kept) as z.infer<typeof UsageByPaneResponseSchema>;
    } catch {
      // Redis down: count again.
    }
    const rows = await this.#repos.proxyLogs.byPane(
      user.id,
      new Date(`${month.firstDay}T00:00:00Z`),
      BUSIEST_PANES,
    );
    const answer = {
      month: month.dashed,
      panes: rows.map((r) => ({
        paneId: r.paneId,
        paneName: r.paneName,
        gallerySlug: r.gallerySlug,
        calls: r.calls,
        cacheHits: r.cacheHits,
        firstCallAt: r.firstAt.toISOString(),
      })),
    };
    try {
      await this.#redis.set(key, JSON.stringify(answer), 'EX', BY_PANE_TTL_SECONDS);
    } catch {
      // Not kept this time.
    }
    return answer;
  }
}
