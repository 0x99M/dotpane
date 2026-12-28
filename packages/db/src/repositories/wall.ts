// The public canvas (FR-21, SEC-35). An owner's reads and writes are scoped by their user id.
// Public reads return approved versions only (`live`), never one that is waiting, sent back or
// taken down, and never a switched-off account's (LR-01). The operator's functions take an id.
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import type { Db } from '../client.ts';
import {
  panes,
  users,
  wallDraws,
  wallPanes,
  wallReports,
  type WallSnapshot,
  wallStats,
} from '../schema.ts';

export type WallPane = typeof wallPanes.$inferSelect;
export type WallDraw = typeof wallDraws.$inferSelect;
export type WallReport = typeof wallReports.$inferSelect;
export type { WallSnapshot };

export interface WallDraft {
  sourcePaneId: string;
  name: string;
  by: string;
  tagline: string;
  link: string;
  categories: string[];
}

/**
 * What anyone may see of a pane: approved, not taken down, its owner not switched off, and
 * (FR-21.15) its owner seen in the app at or after `activeSince`.
 */
const isPublic = (activeSince: Date) =>
  and(
    isNotNull(wallPanes.live),
    isNull(wallPanes.removedAt),
    sql`exists (select 1 from users u where u.id = ${wallPanes.userId} and u.disabled_at is null and u.last_seen_at >= ${activeSince.toISOString()}::timestamptz)`,
  );

const like = (word: string) => `%${word.replace(/[\\%_]/gu, (c) => `\\${c}`)}%`;

// --- the owner's own ----------------------------------------------------------------------------

export async function wallPaneOf(db: Db, userId: string): Promise<WallPane | undefined> {
  const [row] = await db.select().from(wallPanes).where(eq(wallPanes.userId, userId));
  return row;
}

/** The pane's name, if it is still the user's. */
export async function wallSourcePaneName(
  db: Db,
  userId: string,
  paneId: string,
): Promise<string | undefined> {
  const [row] = await db
    .select({ name: panes.name })
    .from(panes)
    .where(and(eq(panes.id, paneId), eq(panes.userId, userId)));
  return row?.name;
}

/** Saves what the owner is editing: makes the entry the first time, changes it after. */
export async function saveWallDraft(
  db: Db,
  userId: string,
  draft: WallDraft,
  now: Date,
): Promise<WallPane> {
  const [row] = await db
    .insert(wallPanes)
    .values({ userId, ...draft, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: wallPanes.userId, set: { ...draft, updatedAt: now } })
    .returning();
  if (row === undefined) throw new Error('wall pane upsert returned no row');
  return row;
}

/** Sends a frozen version for review. An earlier note is cleared; an approved version stays up. */
export async function sendWallPane(
  db: Db,
  userId: string,
  snapshot: WallSnapshot,
  /** The owner's plan now: the size the list shows the pane at until the next draw. */
  plan: WallPane['sizePlan'],
  now: Date,
): Promise<WallPane | undefined> {
  const [row] = await db
    .update(wallPanes)
    .set({
      pending: snapshot,
      pendingAt: now,
      note: null,
      rejectedAt: null,
      sizePlan: plan,
      updatedAt: now,
    })
    .where(eq(wallPanes.userId, userId))
    .returning();
  return row;
}

/** Takes back what was sent and not yet reviewed. */
export async function withdrawWallPane(
  db: Db,
  userId: string,
  now: Date,
): Promise<WallPane | undefined> {
  const [row] = await db
    .update(wallPanes)
    .set({ pending: null, pendingAt: null, updatedAt: now })
    .where(and(eq(wallPanes.userId, userId), isNotNull(wallPanes.pending)))
    .returning();
  return row;
}

export async function deleteWallPane(db: Db, userId: string): Promise<boolean> {
  const rows = await db
    .delete(wallPanes)
    .where(eq(wallPanes.userId, userId))
    .returning({ id: wallPanes.id });
  return rows.length > 0;
}

// --- what anyone sees ---------------------------------------------------------------------------

export async function publicWallPane(
  db: Db,
  id: string,
  activeSince: Date,
): Promise<WallPane | undefined> {
  const [row] = await db
    .select()
    .from(wallPanes)
    .where(and(eq(wallPanes.id, id), isPublic(activeSince)));
  return row;
}

export async function publicWallPanesByIds(
  db: Db,
  ids: readonly string[],
  activeSince: Date,
): Promise<WallPane[]> {
  if (ids.length === 0) return [];
  return await db
    .select()
    .from(wallPanes)
    .where(and(inArray(wallPanes.id, [...ids]), isPublic(activeSince)));
}

export interface WallListFilter {
  category?: string | undefined;
  q?: string | undefined;
  /** The day, as `YYYY-MM-DD`: the list is in a new order each day, the same for everyone. */
  day: string;
  /** FR-21.15: owners seen since then. */
  activeSince: Date;
  limit: number;
  offset: number;
}

/** A page of the public panes, in the day's order, and how many match in all. */
export async function listPublicWallPanes(
  db: Db,
  filter: WallListFilter,
): Promise<{ rows: WallPane[]; total: number }> {
  const where = and(
    isPublic(filter.activeSince),
    filter.category === undefined
      ? undefined
      : sql`${wallPanes.live} -> 'categories' @> ${JSON.stringify([filter.category])}::jsonb`,
    filter.q === undefined
      ? undefined
      : sql`(${wallPanes.live} ->> 'name' ilike ${like(filter.q)} or ${wallPanes.live} ->> 'by' ilike ${like(filter.q)} or ${wallPanes.live} ->> 'tagline' ilike ${like(filter.q)})`,
  );
  const [counted] = await db.select({ n: count() }).from(wallPanes).where(where);
  const rows = await db
    .select()
    .from(wallPanes)
    .where(where)
    .orderBy(sql`md5(${wallPanes.id}::text || ${filter.day})`, asc(wallPanes.id))
    .limit(filter.limit)
    .offset(filter.offset);
  return { rows, total: counted?.n ?? 0 };
}

/** How many public panes each category has, and how many there are in all. */
export async function publicWallCounts(
  db: Db,
  activeSince: Date,
): Promise<{ total: number; byCategory: Record<string, number> }> {
  const [all] = await db.select({ n: count() }).from(wallPanes).where(isPublic(activeSince));
  const rows = await db
    .select({
      category: sql<string>`jsonb_array_elements_text(${wallPanes.live} -> 'categories')`.as(
        'category',
      ),
      n: count(),
    })
    .from(wallPanes)
    .where(isPublic(activeSince))
    .groupBy(sql`category`);
  return {
    total: all?.n ?? 0,
    byCategory: Object.fromEntries(rows.map((r) => [r.category, r.n])),
  };
}

/** Every public pane with its owner: who the daily draw picks from. */
export async function wallCandidates(
  db: Db,
  activeSince: Date,
): Promise<{ id: string; user: typeof users.$inferSelect }[]> {
  const rows = await db
    .select({ id: wallPanes.id, user: users })
    .from(wallPanes)
    .innerJoin(users, eq(users.id, wallPanes.userId))
    .where(isPublic(activeSince))
    .orderBy(asc(wallPanes.id));
  return rows;
}

// --- the day's draw -----------------------------------------------------------------------------

export async function wallDrawOf(db: Db, day: string): Promise<WallDraw | undefined> {
  const [row] = await db.select().from(wallDraws).where(eq(wallDraws.day, day));
  return row;
}

/**
 * Keeps a day's draw, unless one is kept already: two visitors arriving at once get the same
 * wall, the first one stored. The sizes the draw used are kept on the panes for the list.
 */
export async function keepWallDraw(
  db: Db,
  day: string,
  placements: WallDraw['placements'],
  plans: readonly { id: string; plan: 'free' | 'pro' | 'max' | 'ultra' }[],
): Promise<WallDraw> {
  return await db.transaction(async (tx) => {
    const [made] = await tx
      .insert(wallDraws)
      .values({ day, placements })
      .onConflictDoNothing()
      .returning();
    if (made === undefined) {
      const [kept] = await tx.select().from(wallDraws).where(eq(wallDraws.day, day));
      if (kept === undefined) throw new Error('wall draw neither made nor found');
      return kept;
    }
    for (const { id, plan } of plans)
      await tx.update(wallPanes).set({ sizePlan: plan }).where(eq(wallPanes.id, id));
    return made;
  });
}

/** Forgets a day's draw, so the next visit makes a new one (the operator's `wall redraw`). */
export async function dropWallDraw(db: Db, day: string): Promise<boolean> {
  const rows = await db
    .delete(wallDraws)
    .where(eq(wallDraws.day, day))
    .returning({ day: wallDraws.day });
  return rows.length > 0;
}

// --- reports ------------------------------------------------------------------------------------

/** False when the pane is not public (a report of what nobody can see is not kept). */
export async function reportWallPane(
  db: Db,
  report: { wallPaneId: string; reporterId: string | null; reason: string },
  activeSince: Date,
): Promise<boolean> {
  if ((await publicWallPane(db, report.wallPaneId, activeSince)) === undefined) return false;
  await db.insert(wallReports).values(report);
  return true;
}

// --- counts for the owner (FR-21.10) -------------------------------------------------------------

export type WallStatKind = 'views' | 'opens' | 'clicks';

/** One more for a public pane on a day. False when the pane is not public: nothing is counted. */
export async function countWallHit(
  db: Db,
  wallPaneId: string,
  day: string,
  kind: WallStatKind,
  activeSince: Date,
): Promise<boolean> {
  if ((await publicWallPane(db, wallPaneId, activeSince)) === undefined) return false;
  const column = wallStats[kind];
  await db
    .insert(wallStats)
    .values({ wallPaneId, day, [kind]: 1 })
    .onConflictDoUpdate({
      target: [wallStats.wallPaneId, wallStats.day],
      set: { [kind]: sql`${column} + 1` },
    });
  return true;
}

/** A pane's counts for each day from `sinceDay` on, oldest first. */
export async function wallStatsSince(
  db: Db,
  wallPaneId: string,
  sinceDay: string,
): Promise<{ day: string; views: number; opens: number; clicks: number }[]> {
  return await db
    .select({
      day: wallStats.day,
      views: wallStats.views,
      opens: wallStats.opens,
      clicks: wallStats.clicks,
    })
    .from(wallStats)
    .where(and(eq(wallStats.wallPaneId, wallPaneId), sql`${wallStats.day} >= ${sinceDay}`))
    .orderBy(asc(wallStats.day));
}

/** The address of a pane's owner, for the operator's decisions to be sent to. */
export async function wallPaneOwnerEmail(db: Db, id: string): Promise<string | undefined> {
  const [row] = await db
    .select({ email: users.email })
    .from(wallPanes)
    .innerJoin(users, eq(users.id, wallPanes.userId))
    .where(eq(wallPanes.id, id));
  return row?.email;
}

// --- the operator's desk ------------------------------------------------------------------------

export async function wallPaneById(db: Db, id: string): Promise<WallPane | undefined> {
  const [row] = await db.select().from(wallPanes).where(eq(wallPanes.id, id));
  return row;
}

/** What waits for review, the oldest first, with its owner's email. */
export async function wallReviewQueue(db: Db): Promise<(WallPane & { email: string })[]> {
  const rows = await db
    .select({ pane: wallPanes, email: users.email })
    .from(wallPanes)
    .innerJoin(users, eq(users.id, wallPanes.userId))
    .where(isNotNull(wallPanes.pending))
    .orderBy(asc(wallPanes.pendingAt));
  return rows.map((r) => ({ ...r.pane, email: r.email }));
}

/** The version waiting becomes the public one; a take-down and any note end with it. */
export async function approveWallPane(
  db: Db,
  id: string,
  now: Date,
): Promise<WallPane | undefined> {
  const [row] = await db
    .update(wallPanes)
    .set({
      live: sql`${wallPanes.pending}`,
      liveAt: now,
      pending: null,
      pendingAt: null,
      note: null,
      rejectedAt: null,
      removedAt: null,
      updatedAt: now,
    })
    .where(and(eq(wallPanes.id, id), isNotNull(wallPanes.pending)))
    .returning();
  return row;
}

/** The version waiting is sent back with a note; an approved one stays as it was. */
export async function rejectWallPane(
  db: Db,
  id: string,
  note: string,
  now: Date,
): Promise<WallPane | undefined> {
  const [row] = await db
    .update(wallPanes)
    .set({ pending: null, pendingAt: null, note, rejectedAt: now, updatedAt: now })
    .where(and(eq(wallPanes.id, id), isNotNull(wallPanes.pending)))
    .returning();
  return row;
}

/** Takes a public pane down: nobody sees it until a new version is approved. */
export async function removeWallPane(
  db: Db,
  id: string,
  note: string,
  now: Date,
): Promise<WallPane | undefined> {
  const [row] = await db
    .update(wallPanes)
    .set({ removedAt: now, note, updatedAt: now })
    .where(and(eq(wallPanes.id, id), isNotNull(wallPanes.live)))
    .returning();
  return row;
}

/** The newest reports, with the reported pane's public name. */
export async function wallReportsList(
  db: Db,
  limit: number,
): Promise<{ id: string; wallPaneId: string; name: string; reason: string; createdAt: Date }[]> {
  return await db
    .select({
      id: wallReports.id,
      wallPaneId: wallReports.wallPaneId,
      name: wallPanes.name,
      reason: wallReports.reason,
      createdAt: wallReports.createdAt,
    })
    .from(wallReports)
    .innerJoin(wallPanes, eq(wallPanes.id, wallReports.wallPaneId))
    .orderBy(desc(wallReports.createdAt))
    .limit(limit);
}
