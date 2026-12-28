// usage rollup (TDD §18, FR-10.1): copy the Redis counters `usage:{userId}:{yyyymm}` and
// `usage-hits:{userId}:{yyyymm}` for this and last month (UTC, OQ-41) into usage_monthly, as
// they are, so a second run writes the same values (TC-JOB-003). GET /me and GET /usage fall
// back to these rows when Redis is down. LR-49: a row is never lowered, and a counter found
// lower than its row (Redis lost it) first gets the row's count added back, so a lost Redis
// doesn't hand everyone a fresh month's quota. OQ-136: the calls Free gets once are kept the same
// way under USAGE_ONCE, so they are saved and put back with the months.
import { type Db, USAGE_ONCE, type UsageRow, upsertUsage, usageRowsForMonth } from '@dotpane/db';
import type { Redis } from 'ioredis';

export interface Month {
  /** `202611`, as in the Redis keys. */
  compact: string;
  /** `2026-11-01`, as in usage_monthly. */
  firstDay: string;
}

/** This month and the previous one, in UTC. */
export function rollupMonths(now: Date): [Month, Month] {
  const month = (year: number, index: number): Month => {
    const d = new Date(Date.UTC(year, index, 1));
    const iso = d.toISOString().slice(0, 10);
    return { compact: iso.slice(0, 7).replace('-', ''), firstDay: iso };
  };
  return [
    month(now.getUTCFullYear(), now.getUTCMonth()),
    month(now.getUTCFullYear(), now.getUTCMonth() - 1),
  ];
}

const KEY = /^usage:([0-9a-f-]{36}):(\d{6})$/;

/** Every user's counters for one month. */
export async function collectUsage(redis: Redis, month: Month): Promise<UsageRow[]> {
  const userIds: string[] = [];
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(
      cursor,
      'MATCH',
      `usage:*:${month.compact}`,
      'COUNT',
      1000,
    );
    cursor = next;
    for (const key of keys) {
      const id = KEY.exec(key)?.[1];
      if (id !== undefined) userIds.push(id);
    }
  } while (cursor !== '0');
  const unique = [...new Set(userIds)];
  const rows: UsageRow[] = [];
  for (let i = 0; i < unique.length; i += 500) {
    const ids = unique.slice(i, i + 500);
    const calls = await redis.mget(ids.map((id) => `usage:${id}:${month.compact}`));
    const hits = await redis.mget(ids.map((id) => `usage-hits:${id}:${month.compact}`));
    ids.forEach((userId, j) => {
      rows.push({
        userId,
        month: month.firstDay,
        proxyCalls: Number(calls[j] ?? 0),
        cacheHits: Number(hits[j] ?? 0),
      });
    });
  }
  return rows;
}

/** As the api sets on the counters (TDD §13). */
export const USAGE_TTL_SECONDS = 40 * 24 * 60 * 60;
/** As the api sets on the count that never starts again (OQ-136): ten years. */
export const USAGE_ONCE_TTL_SECONDS = 10 * 365 * 24 * 60 * 60;

/**
 * For each counter lower than its row: add the row's count to it, atomically, so calls made
 * since Redis lost it still count on top. Returns 1 if the calls counter was raised.
 */
const RESTORE = `
local raised = 0
for i = 1, 2 do
  local have = tonumber(redis.call('GET', KEYS[i]) or '0')
  local want = tonumber(ARGV[i])
  if have < want then
    redis.call('INCRBY', KEYS[i], want)
    redis.call('EXPIRE', KEYS[i], ARGV[3])
    if i == 1 then raised = 1 end
  end
end
return raised`;

/** LR-49: puts back counters Redis lost, from usage_monthly. Returns how many users'. */
export async function restoreCounters(db: Db, redis: Redis, month: Month): Promise<number> {
  let restored = 0;
  let after: string | null = null;
  for (;;) {
    const page = await usageRowsForMonth(db, month.firstDay, after, 500);
    if (page.length === 0) return restored;
    for (const row of page) {
      const raised = await redis.eval(
        RESTORE,
        2,
        `usage:${row.userId}:${month.compact}`,
        `usage-hits:${row.userId}:${month.compact}`,
        String(row.proxyCalls),
        String(row.cacheHits),
        String(month.compact === USAGE_ONCE.compact ? USAGE_ONCE_TTL_SECONDS : USAGE_TTL_SECONDS),
      );
      if (raised === 1) restored += 1;
    }
    after = page.at(-1)?.userId ?? null;
  }
}

export async function runRollup(deps: {
  db: Db;
  redis: Redis;
  now: Date;
}): Promise<{ rows: number; restored: number }> {
  let rows = 0;
  let restored = 0;
  // OQ-136: the count Free gets once is kept like a month's, under a month that never comes.
  for (const month of [...rollupMonths(deps.now), USAGE_ONCE]) {
    restored += await restoreCounters(deps.db, deps.redis, month);
    rows += await upsertUsage(deps.db, await collectUsage(deps.redis, month));
  }
  return { rows, restored };
}
