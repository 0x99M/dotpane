// Sharing a canvas with people (FR-20, OQ-107): an owner's saved groups, the people a canvas is
// shared with, and each signed-in viewer's state. The owner's functions are scoped by the session
// user (SEC-11). The viewer's functions check that the share names the viewer's own address (or,
// for a link, that they joined it) before returning anything.
import { and, asc, eq, inArray, isNotNull, isNull, ne, notInArray, sql } from 'drizzle-orm';

import type { Db, DbOrTx } from '../client.ts';
import {
  canvasShares,
  canvases,
  peopleShareEmails,
  peopleShareGroups,
  peopleShares,
  secrets,
  shareGroupMembers,
  shareGroups,
  shareViewerKeys,
  shareViewers,
  users,
} from '../schema.ts';

export type ShareGroup = typeof shareGroups.$inferSelect;
export type PeopleShare = typeof peopleShares.$inferSelect;
export type ShareViewer = typeof shareViewers.$inferSelect;
export type ShareKeys = PeopleShare['keys'];

/** Serialises an owner's group and share changes, so a count-then-insert limit can't be raced. */
async function lockUser(tx: DbOrTx, userId: string): Promise<void> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update');
}

const unique = (emails: readonly string[]) => [...new Set(emails)].sort();

// --- groups (the owner's) ---------------------------------------------------------------------

export interface GroupWithMembers {
  group: ShareGroup;
  members: { email: string; opened: boolean }[];
}

/**
 * The owner's groups, by name, with each member and whether they have opened anything the owner
 * shares with people. Nothing says whether an address has an account (OQ-107).
 */
export async function listShareGroups(db: Db, userId: string): Promise<GroupWithMembers[]> {
  const groups = await db
    .select()
    .from(shareGroups)
    .where(eq(shareGroups.userId, userId))
    .orderBy(asc(shareGroups.name), asc(shareGroups.id));
  if (groups.length === 0) return [];
  const members = await db
    .select({
      groupId: shareGroupMembers.groupId,
      email: shareGroupMembers.email,
      opened: sql<boolean>`exists (
        select 1 from ${shareViewers} sv
        join ${users} u on u.id = sv.user_id
        join ${peopleShares} ps on ps.id = sv.people_share_id
        where u.email = "share_group_members"."email" and ps.user_id = ${userId}
          and sv.opened_at is not null)`,
    })
    .from(shareGroupMembers)
    .where(
      inArray(
        shareGroupMembers.groupId,
        groups.map((g) => g.id),
      ),
    )
    .orderBy(asc(shareGroupMembers.email));
  return groups.map((group) => ({
    group,
    members: members
      .filter((m) => m.groupId === group.id)
      .map((m) => ({ email: m.email, opened: m.opened })),
  }));
}

export type GroupWriteResult =
  | { ok: true; group: ShareGroup; added: string[] }
  | { ok: false; reason: 'limit_reached' | 'name_taken' | 'not_found' };

function isUniqueViolation(e: unknown): boolean {
  for (
    let x: unknown = e;
    typeof x === 'object' && x !== null;
    x = (x as { cause?: unknown }).cause
  )
    if ((x as { code?: unknown }).code === '23505') return true;
  return false;
}

/** A new group, unless the owner already has `maxGroups` or one with this name. */
export async function createShareGroup(
  db: Db,
  userId: string,
  name: string,
  emails: readonly string[],
  maxGroups: number,
): Promise<GroupWriteResult> {
  try {
    return await db.transaction(async (tx) => {
      await lockUser(tx, userId);
      const [n] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(shareGroups)
        .where(eq(shareGroups.userId, userId));
      if ((n?.n ?? 0) >= maxGroups) return { ok: false, reason: 'limit_reached' } as const;
      const [group] = await tx.insert(shareGroups).values({ userId, name }).returning();
      if (group === undefined) throw new Error('group insert returned no row');
      const list = unique(emails);
      if (list.length > 0)
        await tx
          .insert(shareGroupMembers)
          .values(list.map((email) => ({ groupId: group.id, email })));
      // A new group is on no share yet, so it reopens nothing (LR-42).
      return { ok: true, group, added: list } as const;
    });
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, reason: 'name_taken' };
    throw e;
  }
}

/** Renames a group and/or replaces its members. `added` are the addresses that weren't in it. */
export async function updateShareGroup(
  db: Db,
  userId: string,
  groupId: string,
  change: { name?: string | undefined; emails?: readonly string[] | undefined },
): Promise<GroupWriteResult> {
  try {
    return await db.transaction(async (tx) => {
      await lockUser(tx, userId);
      const [found] = await tx
        .select()
        .from(shareGroups)
        .where(and(eq(shareGroups.id, groupId), eq(shareGroups.userId, userId)));
      if (found === undefined) return { ok: false, reason: 'not_found' } as const;
      let group = found;
      if (change.name !== undefined && change.name !== found.name) {
        const [renamed] = await tx
          .update(shareGroups)
          .set({ name: change.name, updatedAt: new Date() })
          .where(eq(shareGroups.id, groupId))
          .returning();
        if (renamed !== undefined) group = renamed;
      }
      let added: string[] = [];
      if (change.emails !== undefined) {
        const list = unique(change.emails);
        const before = new Set(
          (
            await tx
              .select({ email: shareGroupMembers.email })
              .from(shareGroupMembers)
              .where(eq(shareGroupMembers.groupId, groupId))
          ).map((r) => r.email),
        );
        added = list.filter((e) => !before.has(e));
        const removed = [...before].filter((e) => !list.includes(e));
        if (removed.length > 0)
          await tx
            .delete(shareGroupMembers)
            .where(
              and(
                eq(shareGroupMembers.groupId, groupId),
                inArray(shareGroupMembers.email, removed),
              ),
            );
        if (added.length > 0)
          await tx.insert(shareGroupMembers).values(added.map((email) => ({ groupId, email })));
        const shares = await shareIdsUsingGroup(tx, groupId);
        await reopenFor(tx, shares, added);
        if (removed.length > 0) await pruneViewers(tx, shares);
      }
      return { ok: true, group, added } as const;
    });
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, reason: 'name_taken' };
    throw e;
  }
}

export async function deleteShareGroup(db: Db, userId: string, groupId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const shares = await shareIdsUsingGroup(tx, groupId);
    const rows = await tx
      .delete(shareGroups)
      .where(and(eq(shareGroups.id, groupId), eq(shareGroups.userId, userId)))
      .returning({ id: shareGroups.id });
    // LR-42: people only that group named stop being viewers of its shares.
    if (rows.length > 0) await pruneViewers(tx, shares);
    return rows.length > 0;
  });
}

/** The people shares (with their canvas names) that use one of the owner's groups. */
export async function sharesUsingGroup(db: Db, userId: string, groupId: string) {
  return db
    .select({ share: peopleShares, canvasName: canvases.name })
    .from(peopleShareGroups)
    .innerJoin(peopleShares, eq(peopleShares.id, peopleShareGroups.shareId))
    .innerJoin(canvases, eq(canvases.id, peopleShares.canvasId))
    .where(and(eq(peopleShareGroups.groupId, groupId), eq(peopleShares.userId, userId)));
}

/** OQ-116: every canvas each of the owner's groups is shared with, by name. */
export async function groupCanvases(
  db: Db,
  userId: string,
): Promise<{ groupId: string; canvasId: string; canvasName: string }[]> {
  return db
    .select({
      groupId: peopleShareGroups.groupId,
      canvasId: canvases.id,
      canvasName: canvases.name,
    })
    .from(peopleShareGroups)
    .innerJoin(peopleShares, eq(peopleShares.id, peopleShareGroups.shareId))
    .innerJoin(canvases, eq(canvases.id, peopleShares.canvasId))
    .innerJoin(shareGroups, eq(shareGroups.id, peopleShareGroups.groupId))
    .where(and(eq(peopleShares.userId, userId), eq(shareGroups.userId, userId)))
    .orderBy(asc(canvases.name));
}

// --- people shares (the owner's) --------------------------------------------------------------

export interface PeopleShareState {
  share: PeopleShare;
  groupIds: string[];
  emails: string[];
}

export async function peopleShareForCanvas(
  db: DbOrTx,
  userId: string,
  canvasId: string,
): Promise<PeopleShareState | undefined> {
  const [share] = await db
    .select()
    .from(peopleShares)
    .where(and(eq(peopleShares.userId, userId), eq(peopleShares.canvasId, canvasId)));
  if (share === undefined) return undefined;
  const [groupRows, emailRows] = await Promise.all([
    db
      .select({ id: peopleShareGroups.groupId })
      .from(peopleShareGroups)
      .where(eq(peopleShareGroups.shareId, share.id)),
    db
      .select({ email: peopleShareEmails.email })
      .from(peopleShareEmails)
      .where(eq(peopleShareEmails.shareId, share.id))
      .orderBy(asc(peopleShareEmails.email)),
  ]);
  return { share, groupIds: groupRows.map((g) => g.id), emails: emailRows.map((e) => e.email) };
}

/** Everyone a share reaches: its own addresses and its groups' members, without duplicates. */
export async function shareAudience(db: DbOrTx, shareId: string): Promise<string[]> {
  const direct = await db
    .select({ email: peopleShareEmails.email })
    .from(peopleShareEmails)
    .where(eq(peopleShareEmails.shareId, shareId));
  const viaGroups = await db
    .select({ email: shareGroupMembers.email })
    .from(peopleShareGroups)
    .innerJoin(shareGroupMembers, eq(shareGroupMembers.groupId, peopleShareGroups.groupId))
    .where(eq(peopleShareGroups.shareId, shareId));
  return unique([...direct, ...viaGroups].map((r) => r.email));
}

/** The members of some of the owner's groups (unknown or foreign ids are left out). */
export async function groupAudience(
  db: DbOrTx,
  userId: string,
  groupIds: readonly string[],
): Promise<{ groupIds: string[]; emails: string[] }> {
  if (groupIds.length === 0) return { groupIds: [], emails: [] };
  const owned = await db
    .select({ id: shareGroups.id })
    .from(shareGroups)
    .where(and(eq(shareGroups.userId, userId), inArray(shareGroups.id, [...groupIds])));
  const ids = owned.map((g) => g.id);
  if (ids.length === 0) return { groupIds: [], emails: [] };
  const rows = await db
    .select({ email: shareGroupMembers.email })
    .from(shareGroupMembers)
    .where(inArray(shareGroupMembers.groupId, ids));
  return { groupIds: ids, emails: unique(rows.map((r) => r.email)) };
}

export type PutPeopleShareResult =
  | { ok: true; state: PeopleShareState; added: string[] }
  | { ok: false; reason: 'not_found' | 'unknown_group' };

/**
 * Creates or replaces the canvas's people share: whose keys, blurring, groups and addresses.
 * `added` are the addresses the share reaches now and didn't before.
 */
export async function putPeopleShare(
  db: Db,
  userId: string,
  canvasId: string,
  next: { keys: ShareKeys; blur: boolean; groupIds: readonly string[]; emails: readonly string[] },
): Promise<PutPeopleShareResult> {
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const [canvas] = await tx
      .select({ id: canvases.id })
      .from(canvases)
      .where(and(eq(canvases.id, canvasId), eq(canvases.userId, userId)));
    if (canvas === undefined) return { ok: false, reason: 'not_found' } as const;
    const groups = await groupAudience(tx, userId, next.groupIds);
    if (groups.groupIds.length !== new Set(next.groupIds).size)
      return { ok: false, reason: 'unknown_group' } as const;
    const existing = await peopleShareForCanvas(tx, userId, canvasId);
    const before = new Set(
      existing === undefined ? [] : await shareAudience(tx, existing.share.id),
    );
    let share: PeopleShare | undefined;
    if (existing === undefined) {
      [share] = await tx
        .insert(peopleShares)
        .values({ userId, canvasId, keys: next.keys, blur: next.blur })
        .returning();
    } else {
      [share] = await tx
        .update(peopleShares)
        .set({ keys: next.keys, blur: next.blur })
        .where(eq(peopleShares.id, existing.share.id))
        .returning();
      await tx.delete(peopleShareGroups).where(eq(peopleShareGroups.shareId, existing.share.id));
      await tx.delete(peopleShareEmails).where(eq(peopleShareEmails.shareId, existing.share.id));
    }
    if (share === undefined) throw new Error('people share write returned no row');
    const emails = unique(next.emails);
    if (groups.groupIds.length > 0)
      await tx
        .insert(peopleShareGroups)
        .values(groups.groupIds.map((groupId) => ({ shareId: share.id, groupId })));
    if (emails.length > 0)
      await tx
        .insert(peopleShareEmails)
        .values(emails.map((email) => ({ shareId: share.id, email })));
    const after = await shareAudience(tx, share.id);
    const added = after.filter((e) => !before.has(e));
    await reopenFor(tx, [share.id], added);
    // Someone the share no longer names loses their keys for it with their viewer row.
    const gone = [...before].filter((e) => !after.includes(e));
    if (gone.length > 0)
      await tx
        .delete(shareViewers)
        .where(
          and(
            eq(shareViewers.peopleShareId, share.id),
            inArray(
              shareViewers.userId,
              tx.select({ id: users.id }).from(users).where(inArray(users.email, gone)),
            ),
          ),
        );
    return {
      ok: true,
      state: { share, groupIds: groups.groupIds, emails },
      added,
    } as const;
  });
}

export async function deletePeopleShare(
  db: Db,
  userId: string,
  canvasId: string,
): Promise<boolean> {
  const rows = await db
    .delete(peopleShares)
    .where(and(eq(peopleShares.userId, userId), eq(peopleShares.canvasId, canvasId)))
    .returning({ id: peopleShares.id });
  return rows.length > 0;
}

/**
 * The owner added these addresses again: anyone of them who had left one of the owner's people
 * shares sees it again (FR-20.8).
 */
/**
 * LR-42: someone added to a share again sees it again: only on the shares being changed, never on
 * another of the owner's shares they left.
 */
async function reopenFor(
  tx: DbOrTx,
  shareIds: readonly string[],
  emails: readonly string[],
): Promise<void> {
  if (emails.length === 0 || shareIds.length === 0) return;
  await tx
    .update(shareViewers)
    .set({ leftAt: null })
    .where(
      and(
        isNotNull(shareViewers.leftAt),
        inArray(shareViewers.peopleShareId, [...shareIds]),
        inArray(
          shareViewers.userId,
          tx
            .select({ id: users.id })
            .from(users)
            .where(inArray(users.email, [...emails])),
        ),
      ),
    );
}

/** The people shares that name a group. */
async function shareIdsUsingGroup(tx: DbOrTx, groupId: string): Promise<string[]> {
  return (
    await tx
      .select({ id: peopleShareGroups.shareId })
      .from(peopleShareGroups)
      .where(eq(peopleShareGroups.groupId, groupId))
  ).map((r) => r.id);
}

/**
 * LR-42: after a group changed, a viewer a share no longer names (directly or through a group)
 * loses their viewer row, and with it the keys they chose for it, as when the share itself
 * stops naming them.
 */
async function pruneViewers(tx: DbOrTx, shareIds: readonly string[]): Promise<void> {
  for (const shareId of shareIds) {
    const audience = await shareAudience(tx, shareId);
    const named = tx
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.email, audience.length === 0 ? [''] : audience));
    await tx
      .delete(shareViewers)
      .where(and(eq(shareViewers.peopleShareId, shareId), notInArray(shareViewers.userId, named)));
  }
}

// --- viewers ----------------------------------------------------------------------------------

/**
 * Whether a people share's audience names this address (directly or through one of its groups).
 * LR-69: a UNION of the two lookups by address, each on its own index, so the list of canvases
 * shared with someone (asked on every app load) reads only the shares naming them, not every share.
 */
// The outer column is written out in full: Drizzle leaves columns unqualified in single-table
// queries, and an unqualified name inside a subquery binds to the inner table.
const namesAddress = (email: string) =>
  sql`"people_shares"."id" in (select pe.share_id from ${peopleShareEmails} pe where pe.email = ${email} union select pg.share_id from ${shareGroupMembers} gm join ${peopleShareGroups} pg on pg.group_id = gm.group_id where gm.email = ${email})`;

export interface ViewerShareRow {
  kind: 'people' | 'link';
  id: string;
  ownerId: string;
  canvasId: string;
  canvasName: string;
  keys: ShareKeys;
  blur: boolean;
  viewer: ShareViewer | null;
}

/**
 * Every share the viewer can open and hasn't left: people shares naming their address (not their
 * own canvases) and links on viewers' own keys they joined.
 */
export async function sharesForViewer(
  db: Db,
  viewer: { id: string; email: string },
): Promise<ViewerShareRow[]> {
  const people = await db
    .select({ share: peopleShares, canvasName: canvases.name, viewer: shareViewers })
    .from(peopleShares)
    .innerJoin(canvases, eq(canvases.id, peopleShares.canvasId))
    .leftJoin(
      shareViewers,
      and(eq(shareViewers.peopleShareId, peopleShares.id), eq(shareViewers.userId, viewer.id)),
    )
    .where(
      and(
        ne(peopleShares.userId, viewer.id),
        namesAddress(viewer.email),
        isNull(shareViewers.leftAt),
      ),
    )
    .orderBy(asc(canvases.name), asc(peopleShares.id));
  const links = await db
    .select({ share: canvasShares, canvasName: canvases.name, viewer: shareViewers })
    .from(shareViewers)
    .innerJoin(canvasShares, eq(canvasShares.id, shareViewers.linkShareId))
    .innerJoin(canvases, eq(canvases.id, canvasShares.canvasId))
    .where(
      and(
        eq(shareViewers.userId, viewer.id),
        isNull(shareViewers.leftAt),
        eq(canvasShares.keys, 'viewer'),
        ne(canvasShares.userId, viewer.id),
      ),
    )
    .orderBy(asc(canvases.name), asc(canvasShares.id));
  return [
    ...people.map((r) => ({
      kind: 'people' as const,
      id: r.share.id,
      ownerId: r.share.userId,
      canvasId: r.share.canvasId,
      canvasName: r.canvasName,
      keys: r.share.keys,
      blur: r.share.blur,
      viewer: r.viewer,
    })),
    ...links.map((r) => ({
      kind: 'link' as const,
      id: r.share.id,
      ownerId: r.share.userId,
      canvasId: r.share.canvasId,
      canvasName: r.canvasName,
      keys: r.share.keys,
      blur: r.share.blur,
      viewer: r.viewer,
    })),
  ];
}

/** One share the viewer can open (see sharesForViewer), by id. */
export async function shareForViewer(
  db: Db,
  viewer: { id: string; email: string },
  shareId: string,
): Promise<ViewerShareRow | undefined> {
  const [people] = await db
    .select({ share: peopleShares, canvasName: canvases.name, viewer: shareViewers })
    .from(peopleShares)
    .innerJoin(canvases, eq(canvases.id, peopleShares.canvasId))
    .leftJoin(
      shareViewers,
      and(eq(shareViewers.peopleShareId, peopleShares.id), eq(shareViewers.userId, viewer.id)),
    )
    .where(
      and(
        eq(peopleShares.id, shareId),
        ne(peopleShares.userId, viewer.id),
        namesAddress(viewer.email),
        isNull(shareViewers.leftAt),
      ),
    );
  if (people !== undefined)
    return {
      kind: 'people',
      id: people.share.id,
      ownerId: people.share.userId,
      canvasId: people.share.canvasId,
      canvasName: people.canvasName,
      keys: people.share.keys,
      blur: people.share.blur,
      viewer: people.viewer,
    };
  const [link] = await db
    .select({ share: canvasShares, canvasName: canvases.name, viewer: shareViewers })
    .from(shareViewers)
    .innerJoin(canvasShares, eq(canvasShares.id, shareViewers.linkShareId))
    .innerJoin(canvases, eq(canvases.id, canvasShares.canvasId))
    .where(
      and(
        eq(canvasShares.id, shareId),
        eq(shareViewers.userId, viewer.id),
        isNull(shareViewers.leftAt),
        eq(canvasShares.keys, 'viewer'),
        ne(canvasShares.userId, viewer.id),
      ),
    );
  if (link === undefined) return undefined;
  return {
    kind: 'link',
    id: link.share.id,
    ownerId: link.share.userId,
    canvasId: link.share.canvasId,
    canvasName: link.canvasName,
    keys: link.share.keys,
    blur: link.share.blur,
    viewer: link.viewer,
  };
}

/** The viewer's row for a share, made if missing (and kept as it is if they left). */
export async function ensureShareViewer(
  db: DbOrTx,
  share: { kind: 'people' | 'link'; id: string },
  userId: string,
): Promise<ShareViewer> {
  const ids =
    share.kind === 'people'
      ? { peopleShareId: share.id, linkShareId: null }
      : { peopleShareId: null, linkShareId: share.id };
  const [made] = await db
    .insert(shareViewers)
    .values({ ...ids, userId })
    .onConflictDoNothing()
    .returning();
  if (made !== undefined) return made;
  const [row] = await db
    .select()
    .from(shareViewers)
    .where(
      and(
        eq(shareViewers.userId, userId),
        share.kind === 'people'
          ? eq(shareViewers.peopleShareId, share.id)
          : eq(shareViewers.linkShareId, share.id),
      ),
    );
  if (row === undefined) throw new Error('share viewer row missing after insert');
  return row;
}

/** Joining a link on viewers' own keys: makes the row, and undoes an earlier Leave. */
export async function joinLinkShare(db: Db, linkShareId: string, userId: string) {
  const row = await ensureShareViewer(db, { kind: 'link', id: linkShareId }, userId);
  if (row.leftAt !== null)
    await db.update(shareViewers).set({ leftAt: null }).where(eq(shareViewers.id, row.id));
  return row;
}

export async function markShareOpened(db: Db, viewerId: string, at: Date): Promise<void> {
  await db
    .update(shareViewers)
    .set({ openedAt: at })
    .where(and(eq(shareViewers.id, viewerId), isNull(shareViewers.openedAt)));
}

export async function leaveShare(db: Db, viewerId: string, at: Date): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(shareViewers).set({ leftAt: at }).where(eq(shareViewers.id, viewerId));
    await tx.delete(shareViewerKeys).where(eq(shareViewerKeys.viewerId, viewerId));
  });
}

/** The viewer's slot → secret id for a share. */
export async function shareViewerKeyMap(db: Db, viewerId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ slot: shareViewerKeys.slot, secretId: shareViewerKeys.secretId })
    .from(shareViewerKeys)
    .where(eq(shareViewerKeys.viewerId, viewerId));
  return new Map(rows.map((r) => [r.slot, r.secretId]));
}

/**
 * Replaces the viewer's keys for a share and records the hosts they approved. Every secret must
 * be the viewer's own: false (and nothing changed) otherwise.
 */
export async function setShareViewerKeys(
  db: Db,
  viewer: { id: string; userId: string },
  keys: readonly { slot: string; secretId: string }[],
  approvedHosts: readonly string[],
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const ids = [...new Set(keys.map((k) => k.secretId))];
    if (ids.length > 0) {
      const owned = await tx
        .select({ id: secrets.id })
        .from(secrets)
        .where(and(eq(secrets.userId, viewer.userId), inArray(secrets.id, ids)));
      if (owned.length !== ids.length) return false;
    }
    await tx.delete(shareViewerKeys).where(eq(shareViewerKeys.viewerId, viewer.id));
    if (keys.length > 0)
      await tx
        .insert(shareViewerKeys)
        .values(keys.map((k) => ({ viewerId: viewer.id, slot: k.slot, secretId: k.secretId })));
    await tx
      .update(shareViewers)
      .set({ approvedHosts: unique(approvedHosts) })
      .where(eq(shareViewers.id, viewer.id));
    return true;
  });
}

/**
 * FR-20.9: an address some people share names (directly or through a group) may make an account
 * while sign-up is invite-only, as if invited.
 */
export async function isSharedAddress(db: DbOrTx, email: string): Promise<boolean> {
  const [row] = await db
    .select({ one: sql<number>`1` })
    .from(peopleShares)
    .where(namesAddress(email))
    .limit(1);
  return row !== undefined;
}
