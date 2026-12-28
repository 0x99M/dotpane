// Alerts from panes (FR-19, OQ-105), scoped by the session user (SEC-11).
import { and, count, desc, eq, gt, isNotNull, sql } from 'drizzle-orm';

import type { Db } from '../client.ts';
import { alerts, instances, panes, users } from '../schema.ts';

export type Alert = typeof alerts.$inferSelect;
export type NewAlert = typeof alerts.$inferInsert;

export async function insertAlert(db: Db, alert: NewAlert): Promise<Alert> {
  const [row] = await db.insert(alerts).values(alert).returning();
  if (row === undefined) throw new Error('alert insert returned no row');
  return row;
}

/** The user's latest alerts, newest first. */
export async function latestAlerts(db: Db, userId: string, limit: number): Promise<Alert[]> {
  return db
    .select()
    .from(alerts)
    .where(eq(alerts.userId, userId))
    .orderBy(desc(alerts.createdAt), desc(alerts.id))
    .limit(limit);
}

/**
 * OQ-116 (screen 18): when the user last looked at their alerts, how many came since, and which
 * Gallery pane each of the latest came from (for its picture), where its placement still exists.
 */
export async function alertsSeen(
  db: Db,
  userId: string,
  limit: number,
): Promise<{
  seenAt: Date | null;
  newCount: number;
  pictures: { alertId: string; gallerySlug: string }[];
}> {
  const [user] = await db
    .select({ seenAt: users.alertsSeenAt })
    .from(users)
    .where(eq(users.id, userId));
  const seenAt = user?.seenAt ?? null;
  const [fresh] = await db
    .select({ n: count() })
    .from(alerts)
    .where(
      seenAt === null
        ? eq(alerts.userId, userId)
        : and(eq(alerts.userId, userId), gt(alerts.createdAt, seenAt)),
    );
  const latest = db
    .select({ id: alerts.id, instanceId: alerts.instanceId })
    .from(alerts)
    .where(eq(alerts.userId, userId))
    .orderBy(desc(alerts.createdAt), desc(alerts.id))
    .limit(limit)
    .as('latest');
  const rows = await db
    .select({ alertId: latest.id, gallerySlug: panes.gallerySlug })
    .from(latest)
    .innerJoin(instances, eq(instances.id, latest.instanceId))
    .innerJoin(panes, and(eq(panes.id, instances.paneId), eq(panes.userId, userId)))
    .where(isNotNull(panes.gallerySlug));
  return {
    seenAt,
    newCount: fresh?.n ?? 0,
    pictures: rows.flatMap((r) =>
      r.gallerySlug === null ? [] : [{ alertId: r.alertId, gallerySlug: r.gallerySlug }],
    ),
  };
}

/**
 * The user has looked: alerts up to now are no longer new. The database's clock, the one that
 * stamps each alert (`created_at`), so the two are always compared on the same clock.
 */
export async function markAlertsSeen(db: Db, userId: string): Promise<void> {
  await db
    .update(users)
    .set({ alertsSeenAt: sql`now()` })
    .where(eq(users.id, userId));
}
