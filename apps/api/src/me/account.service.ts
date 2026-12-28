// GET /me and account deletion (FR-01.5, OQ-03).
import { sha256Hex, type DekCache } from '@dotpane/crypto';
import { type Db, deleteAccount, type User, usageForMonth } from '@dotpane/db';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

import { BillingService } from '../billing/billing.service.ts';
import type { Clock } from '../clock.ts';
import { deleteMatchingAll, proxyCachePattern } from '../redis/keys.ts';
import { withoutTag } from '../auth/magic-link/magic-link.service.ts';
import { CLOCK, DB, DEK_CACHE, LOGGER, REDIS } from '../tokens.ts';

/** `YYYYMM` and `YYYY-MM` for a UTC month (OQ-41). */
export function utcMonth(date: Date): { compact: string; dashed: string; firstDay: string } {
  const y = String(date.getUTCFullYear());
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return { compact: `${y}${m}`, dashed: `${y}-${m}`, firstDay: `${y}-${m}-01` };
}

/** Every Redis key pattern that belongs to a user (TDD §13, OQ-03). */
export function userRedisPatterns(
  userId: string,
  email: string,
  instanceIds: readonly string[],
  accessTokenIds: readonly string[] = [],
): string[] {
  return [
    `usage:${userId}:*`,
    `usage-hits:${userId}:*`,
    // OQ-116: the month's calls by pane, kept five minutes.
    `usage-panes:${userId}:*`,
    proxyCachePattern(userId),
    `rl:proxy:${userId}`,
    // LR-69: the per-user limits added since; each would expire within the hour anyway.
    `rl:api:${userId}`,
    `rl:api-own:${userId}`,
    `rl:share-upstream:${userId}`,
    `rl:secret-writes:${userId}`,
    `rl:versions:${userId}`,
    `rl:alert-user:${userId}`,
    `rl:redeem:${userId}`,
    `inflight:proxy:${userId}`,
    `inflight:slots:${userId}`,
    `rl:magic:${sha256Hex(withoutTag(email))}:*`,
    `cache-bytes:${userId}:*`,
    `cache-hit-bytes:${userId}:*`,
    `rl:billing:${userId}`,
    ...instanceIds.map((id) => `rl:storage:${id}`),
    // The hashes of the user's own calls a read-only link may repeat (FR-17.3).
    ...instanceIds.map((id) => `share:gets:${id}`),
    // Alerts from panes (FR-19): their limits per placement.
    ...instanceIds.map((id) => `rl:alert:${id}`),
    ...instanceIds.map((id) => `alert:key:${id}:*`),
    // The daily alert-email count from before FR-19.3 changed; such keys expire within a day.
    `rl:alert-email:${userId}`,
    // Invitation emails sent for the user's shares with people today (FR-20.7).
    `rl:share-mail:${userId}:*`,
    // Versions sent for the public canvas today (FR-21.3).
    `rl:wall:send:${userId}:*`,
    `mcp:user:${userId}:*`,
    ...accessTokenIds.map((id) => `mcp:token:${id}:*`),
  ];
}

@Injectable()
export class AccountService {
  readonly #db: Db;
  readonly #redis: Redis;
  readonly #clock: Clock;
  readonly #logger: Logger;
  readonly #dekCache: DekCache;
  readonly #billing: BillingService;

  constructor(
    @Inject(DB) db: Db,
    @Inject(REDIS) redis: Redis,
    @Inject(CLOCK) clock: Clock,
    @Inject(LOGGER) logger: Logger,
    @Inject(DEK_CACHE) dekCache: DekCache,
    @Inject(BillingService) billing: BillingService,
  ) {
    this.#billing = billing;
    this.#db = db;
    this.#redis = redis;
    this.#clock = clock;
    this.#logger = logger;
    this.#dekCache = dekCache;
  }

  async me(user: User) {
    const month = utcMonth(this.#clock.now());
    let proxyCalls: number;
    try {
      proxyCalls = Number((await this.#redis.get(`usage:${user.id}:${month.compact}`)) ?? 0);
    } catch {
      // Redis down: fall back to the last hourly rollup.
      proxyCalls = await usageForMonth(this.#db, user.id, month.firstDay);
    }
    const { plan, limits } = await this.#billing.limits(user);
    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        avatarUrl: user.avatarUrl,
        githubLinked: user.githubId !== null,
      },
      lastCanvasId: user.lastCanvasId,
      plan,
      limits: {
        minRefreshSeconds: limits.minRefreshSeconds,
        proxyMonthly: limits.proxyMonthly,
        proxyPerMinute: limits.proxyPerMinute,
        canvasesPerUser: limits.canvasesPerUser,
        panesPerUser: limits.panesPerUser,
        secretsPerUser: limits.secretsPerUser,
      },
      usage: { month: month.dashed, proxyCalls },
    };
  }

  /** Hard delete (OQ-03). The DEK goes with the user row, so remaining ciphertext is unreadable. */
  async delete(user: User): Promise<void> {
    const deleted = await deleteAccount(this.#db, user.id);
    this.#dekCache.delete(user.id);
    if (deleted === undefined) return;
    try {
      await deleteMatchingAll(
        this.#redis,
        userRedisPatterns(user.id, deleted.email, deleted.instanceIds, deleted.accessTokenIds),
      );
    } catch (err) {
      // The database is authoritative and already clean; leftover counters expire on their own.
      this.#logger.error({ err, userId: user.id }, 'account deletion: redis cleanup failed');
    }
  }
}
