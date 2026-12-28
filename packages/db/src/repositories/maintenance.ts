// Retention and usage rollup for apps/jobs (TDD §18, FR-11.2, FR-10.1). These are system-wide
// maintenance queries, not user requests, so unlike the repositories they are not scoped by a
// session user id.
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';

import type { Db } from '../client.ts';
import { canvasShares, sessions, usageMonthly, users } from '../schema.ts';

/** How long rows are kept (TDD §18). */
export const RETENTION = {
  proxyLogsDays: 30,
  magicLinksDays: 1,
  auditLogDays: 365,
  /** Alerts from panes (FR-19, ALERTS.retentionDays). */
  alertsDays: 90,
  /** LR-63: an agent's app registered this long ago and never granted is deleted. */
  idleOAuthClientDays: 30,
} as const;

/** The tables cleanup trims, each with its key and the timestamp that decides. */
const TARGETS = {
  proxy_logs: { key: 'id', at: 'created_at' },
  sessions: { key: 'id', at: 'expires_at' },
  magic_links: { key: 'token_hash', at: 'created_at' },
  audit_log: { key: 'id', at: 'created_at' },
  alerts: { key: 'id', at: 'created_at' },
  // LR-63: agents' sign-in data once it can no longer be used. A grant's codes and tokens go
  // with it (on delete cascade).
  oauth_grants: { key: 'id', at: 'expires_at' },
  oauth_codes: { key: 'code_hash', at: 'expires_at' },
  oauth_tokens: { key: 'token_hash', at: 'expires_at' },
} as const;

export type CleanupTable = keyof typeof TARGETS;

/**
 * Deletes rows of `table` whose timestamp is before `before`, `batchSize` at a time, so no single
 * statement holds locks on a large range. Returns the number of rows deleted.
 */
export async function deleteBefore(
  db: Db,
  table: CleanupTable,
  before: Date,
  batchSize: number,
  options: {
    onBatch?: (deleted: number) => void;
    /**
     * LR-69: stop starting batches once this returns true, so one large table can't use up the
     * job's whole run; what is left goes next time.
     */
    timeUp?: () => boolean;
  } = {},
): Promise<number> {
  const { key, at } = TARGETS[table];
  const t = sql.identifier(table);
  const k = sql.identifier(key);
  const c = sql.identifier(at);
  let total = 0;
  for (;;) {
    const result = await db.execute(
      sql`delete from ${t} where ${k} in (select ${k} from ${t} where ${c} < ${before.toISOString()} order by ${c} limit ${batchSize})`,
    );
    const deleted = result.rowCount ?? 0;
    if (deleted === 0) return total;
    total += deleted;
    options.onBatch?.(deleted);
    if (options.timeUp?.() === true) return total;
  }
}

/**
 * LR-63: deletes registered agent apps created before `before` that no user has a grant for, so
 * registrations (anyone may make one) don't pile up for good. Returns how many went.
 */
export async function deleteIdleOAuthClients(db: Db, before: Date): Promise<number> {
  const result = await db.execute(
    sql`delete from oauth_clients c where c.created_at < ${before.toISOString()} and not exists (select 1 from oauth_grants g where g.client_id = c.id)`,
  );
  return result.rowCount ?? 0;
}

export interface UsageRow {
  userId: string;
  /** First day of the month, `YYYY-MM-01`. */
  month: string;
  proxyCalls: number;
  cacheHits: number;
}

/**
 * Writes the counters as they are (not added), so running the rollup again changes nothing.
 * Users that no longer exist are skipped (OQ-03: their counters may outlive the account until
 * they expire). Returns the number of rows written.
 */
export async function upsertUsage(db: Db, rows: readonly UsageRow[]): Promise<number> {
  let written = 0;
  // LR-69: in chunks; one statement for every user failed past 16,383 rows (65,535 parameters).
  for (let i = 0; i < rows.length; i += USAGE_CHUNK) {
    const chunk = rows.slice(i, i + USAGE_CHUNK);
    const ids = [...new Set(chunk.map((r) => r.userId))];
    const existing = new Set(
      (await db.select({ id: users.id }).from(users).where(inArray(users.id, ids))).map(
        (u) => u.id,
      ),
    );
    const live = chunk.filter((r) => existing.has(r.userId));
    if (live.length === 0) continue;
    await db
      .insert(usageMonthly)
      .values(live)
      .onConflictDoUpdate({
        target: [usageMonthly.userId, usageMonthly.month],
        // LR-49: never lower. Counters only grow within a month, so a lower one means Redis lost
        // them; the row keeps what was counted, and the rollup puts it back into Redis.
        set: {
          proxyCalls: sql`greatest(${usageMonthly.proxyCalls}, excluded.proxy_calls)`,
          cacheHits: sql`greatest(${usageMonthly.cacheHits}, excluded.cache_hits)`,
        },
      });
    written += live.length;
  }
  return written;
}

/**
 * Where a count that never starts again is kept (OQ-136: Free's calls made with a key): the same
 * Redis counter and usage_monthly row as a month's, under a month that never comes. So the hourly
 * rollup saves it and puts it back after a lost Redis like any other (LR-49), with no table of its
 * own. `compact` is the counter's suffix, `firstDay` the row's month.
 */
export const USAGE_ONCE = { compact: '000000', firstDay: '1970-01-01' } as const;

/** One month's rows of usage_monthly (`month` is its first day), a page at a time, by user id. */
export async function usageRowsForMonth(
  db: Db,
  month: string,
  after: string | null,
  limit: number,
): Promise<UsageRow[]> {
  const rows = await db
    .select({
      userId: usageMonthly.userId,
      proxyCalls: usageMonthly.proxyCalls,
      cacheHits: usageMonthly.cacheHits,
    })
    .from(usageMonthly)
    .where(
      and(
        eq(usageMonthly.month, month),
        after === null ? undefined : gt(usageMonthly.userId, after),
      ),
    )
    .orderBy(asc(usageMonthly.userId))
    .limit(limit);
  return rows.map((r) => ({ ...r, month }));
}

/** Rows per usage upsert statement (LR-69). */
export const USAGE_CHUNK = 1000;

/**
 * LR-01 (FR-01.7): switches an account off or on. Off ends its sessions at once (its tokens and
 * OAuth grants stop at the next call, which checks the account); nothing is deleted, so it can be
 * switched on again. Returns false for an unknown address.
 */
export async function setAccountDisabled(
  db: Db,
  email: string,
  disabled: boolean,
  now: Date = new Date(),
): Promise<{ userId: string } | undefined> {
  return db.transaction(async (tx) => {
    const [user] = await tx
      .update(users)
      .set({ disabledAt: disabled ? now : null, updatedAt: now })
      .where(eq(users.email, email.trim().toLowerCase()))
      .returning({ id: users.id });
    if (user === undefined) return undefined;
    if (disabled) await tx.delete(sessions).where(eq(sessions.userId, user.id));
    return { userId: user.id };
  });
}

/** LR-01: ends a read-only link by its id (the operator's `account stop-link`). */
export async function stopLink(db: Db, shareId: string): Promise<boolean> {
  const rows = await db
    .delete(canvasShares)
    .where(eq(canvasShares.id, shareId))
    .returning({ id: canvasShares.id });
  return rows.length > 0;
}
