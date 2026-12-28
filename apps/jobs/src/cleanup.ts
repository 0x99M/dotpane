// cleanup (TDD §18, FR-11.2): proxy logs after 30 days (in batches), sessions once expired, magic
// links after a day, audit rows after a year, alerts from panes after 90 days (FR-19), and agents'
// expired grants, codes and tokens, and apps never granted after 30 days (LR-63).
import {
  type CleanupTable,
  type Db,
  deleteBefore,
  deleteIdleOAuthClients,
  RETENTION,
} from '@dotpane/db';
import type { Logger } from 'pino';

const DAY = 24 * 60 * 60 * 1000;

export interface CleanupResult {
  proxyLogs: number;
  sessions: number;
  magicLinks: number;
  auditLog: number;
  alerts: number;
  /** LR-63: expired agent grants, codes and tokens, and apps never granted. */
  oauth: number;
}

/**
 * LR-69: the share of the job's run each table may take. Proxy logs are by far the largest; each
 * table stops at its own limit, so the rest are still reached, and what is left waits a day.
 */
export const CLEANUP_SHARES = { proxyLogs: 0.4, eachOther: 0.06 } as const;

export async function runCleanup(deps: {
  db: Db;
  now: Date;
  batchSize: number;
  logger: Logger;
  /** The job's whole run (JOB_TIMEOUT_MS); each table gets its share of it. */
  budgetMs?: number;
  /** Milliseconds, for tests. */
  clock?: () => number;
}): Promise<CleanupResult> {
  const { db, now, batchSize, logger } = deps;
  const budgetMs = deps.budgetMs ?? Number.POSITIVE_INFINITY;
  const clock = deps.clock ?? Date.now;
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const step = (table: CleanupTable, before: Date, share: number) => {
    const until = clock() + budgetMs * share;
    return deleteBefore(db, table, before, batchSize, {
      onBatch: (n) => {
        logger.debug({ table, deleted: n }, 'batch');
      },
      timeUp: () => {
        if (clock() < until) return false;
        logger.warn({ table }, 'cleanup time up for this table; the rest waits for the next run');
        return true;
      },
    });
  };
  const other = CLEANUP_SHARES.eachOther;
  const proxyLogs = await step(
    'proxy_logs',
    ago(RETENTION.proxyLogsDays),
    CLEANUP_SHARES.proxyLogs,
  );
  const sessions = await step('sessions', now, other);
  const magicLinks = await step('magic_links', ago(RETENTION.magicLinksDays), other);
  const auditLog = await step('audit_log', ago(RETENTION.auditLogDays), other);
  const alerts = await step('alerts', ago(RETENTION.alertsDays), other);
  const oauth =
    (await step('oauth_grants', now, other)) +
    (await step('oauth_codes', now, other)) +
    (await step('oauth_tokens', now, other)) +
    (await deleteIdleOAuthClients(db, ago(RETENTION.idleOAuthClientDays)));
  return { proxyLogs, sessions, magicLinks, auditLog, alerts, oauth };
}
