// Repositories (TDD §3, SEC-11). Every function takes the session `userId` first and scopes every
// query by it, directly or through the ownership chain (instance → canvas → user,
// version → pane → user, storage → instance → canvas → user). Another user's id behaves exactly
// like a missing id: undefined / false / empty (TC-IDOR-002).
import type { Section } from '@dotpane/shared';
import { and, asc, count, desc, eq, gt, gte, inArray, isNull, max, sql } from 'drizzle-orm';

import type { Db, DbOrTx } from '../client.ts';
import {
  accessTokens,
  auditLog,
  oauthClients,
  oauthGrants,
  canvases,
  instanceSecretBindings,
  instanceStorage,
  instances,
  paneVersions,
  panes,
  previewBindings,
  proxyLogs,
  secrets,
  users,
} from '../schema.ts';

export type Canvas = typeof canvases.$inferSelect;
export type Pane = typeof panes.$inferSelect;
export type PaneVersion = typeof paneVersions.$inferSelect;
export type Instance = typeof instances.$inferSelect;
export type Secret = typeof secrets.$inferSelect;

// Correlated subqueries below use explicit aliases on purpose: in single-table queries Drizzle
// renders columns unqualified, so ${table.id} inside a subquery would bind to the inner table.

/**
 * A business rule that can only be checked atomically inside the repository's transaction
 * (limits under a row lock, optimistic layout versions). The api maps `reason` to its error code.
 */
export class RepositoryConflict extends Error {
  readonly reason: 'limit_reached' | 'layout_conflict' | 'layout_invalid';
  constructor(reason: RepositoryConflict['reason']) {
    super(reason);
    this.name = 'RepositoryConflict';
    this.reason = reason;
  }
}

/** Serialises a user's own creates so a count-then-insert limit check can't be raced. */
async function lockUser(tx: DbOrTx, userId: string): Promise<void> {
  // NO KEY UPDATE: doesn't block the KEY SHARE locks that inserts referencing the user take.
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update');
}

/** restrict_violation (ON DELETE RESTRICT) and foreign_key_violation. */
const FK_CODES = new Set(['23001', '23503']);
/** Drizzle wraps driver errors; the pg error (with its SQLSTATE code) may be the cause. */
function isFkViolation(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const code = (e as { code?: unknown }).code;
  return (
    (typeof code === 'string' && FK_CODES.has(code)) ||
    isFkViolation((e as { cause?: unknown }).cause)
  );
}

async function ownsCanvas(
  tx: DbOrTx,
  userId: string,
  canvasId: string,
  lock = false,
): Promise<Canvas | undefined> {
  const q = tx
    .select()
    .from(canvases)
    .where(and(eq(canvases.id, canvasId), eq(canvases.userId, userId)));
  const [row] = lock ? await q.for('update') : await q;
  return row;
}

async function ownsPane(
  tx: DbOrTx,
  userId: string,
  paneId: string,
  lock = false,
): Promise<Pane | undefined> {
  const q = tx
    .select()
    .from(panes)
    .where(and(eq(panes.id, paneId), eq(panes.userId, userId)));
  const [row] = lock ? await q.for('update') : await q;
  return row;
}

async function ownedInstance(
  tx: DbOrTx,
  userId: string,
  instanceId: string,
  lock = false,
): Promise<(Instance & { userId: string }) | undefined> {
  const q = tx
    .select({ instance: instances, userId: canvases.userId })
    .from(instances)
    .innerJoin(canvases, eq(canvases.id, instances.canvasId))
    .where(and(eq(instances.id, instanceId), eq(canvases.userId, userId)));
  // NO KEY UPDATE: serialises writers of this instance without blocking the KEY SHARE locks
  // that binding and storage inserts take on it.
  const [row] = lock ? await q.for('no key update', { of: instances }) : await q;
  return row === undefined ? undefined : { ...row.instance, userId: row.userId };
}

/** OQ-32: moves `canvasId` to index `to` and renumbers the user's canvases 0..n-1. */
async function moveCanvas(
  tx: DbOrTx,
  userId: string,
  canvasId: string,
  to: number,
): Promise<boolean> {
  const rows = await tx
    .select({ id: canvases.id })
    .from(canvases)
    .where(eq(canvases.userId, userId))
    .orderBy(asc(canvases.position), asc(canvases.createdAt))
    .for('update');
  const ids = rows.map((r) => r.id);
  const from = ids.indexOf(canvasId);
  if (from === -1) return false;
  ids.splice(from, 1);
  ids.splice(Math.max(0, Math.min(to, ids.length)), 0, canvasId);
  for (const [position, id] of ids.entries()) {
    await tx.update(canvases).set({ position }).where(eq(canvases.id, id));
  }
  return true;
}

async function bumpLayout(tx: DbOrTx, canvasId: string): Promise<number> {
  const [row] = await tx
    .update(canvases)
    .set({ layoutVersion: sql`${canvases.layoutVersion} + 1`, updatedAt: new Date() })
    .where(eq(canvases.id, canvasId))
    .returning({ layoutVersion: canvases.layoutVersion });
  return row?.layoutVersion ?? 0;
}

/** Secret ids (non-null) that all belong to the user. */
async function ownsSecrets(tx: DbOrTx, userId: string, ids: readonly string[]): Promise<boolean> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return true;
  const [row] = await tx
    .select({ n: count() })
    .from(secrets)
    .where(and(eq(secrets.userId, userId), inArray(secrets.id, unique)));
  return row?.n === unique.length;
}

type SlotMap = Readonly<Record<string, string | null>>;

// --------------------------------------------------------------------------------------------

export function usersRepository(db: Db) {
  return {
    async get(userId: string) {
      const [row] = await db.select().from(users).where(eq(users.id, userId));
      return row;
    },
    /** First secret creates the user's DEK (TDD §10.1). Returns the DEK that is actually stored. */
    async setDataKeyIfAbsent(userId: string, wrappedDek: string, kmsKeyId: string) {
      await db
        .update(users)
        .set({ wrappedDek, kmsKeyId, updatedAt: new Date() })
        .where(and(eq(users.id, userId), isNull(users.wrappedDek)));
      const [row] = await db
        .select({ wrappedDek: users.wrappedDek, kmsKeyId: users.kmsKeyId })
        .from(users)
        .where(eq(users.id, userId));
      return row;
    },
    /** FR-02.3 / OQ-31. Only the user's own canvas can become their last canvas. */
    async setLastCanvas(userId: string, canvasId: string): Promise<boolean> {
      const rows = await db
        .update(users)
        .set({ lastCanvasId: canvasId })
        .where(
          and(
            eq(users.id, userId),
            sql`exists (select 1 from canvases c where c.id = ${canvasId} and c.user_id = ${userId})`,
          ),
        )
        .returning({ id: users.id });
      return rows.length === 1;
    },
  };
}

export function canvasesRepository(db: Db) {
  return {
    async list(userId: string) {
      return db
        .select({
          id: canvases.id,
          name: canvases.name,
          kind: canvases.kind,
          columns: canvases.columns,
          cellHeight: canvases.cellHeight,
          position: canvases.position,
          layoutVersion: canvases.layoutVersion,
          instanceCount: sql<number>`(select count(*)::int from instances i where i.canvas_id = "canvases"."id")`,
        })
        .from(canvases)
        .where(eq(canvases.userId, userId))
        .orderBy(asc(canvases.position), asc(canvases.createdAt));
    },
    get(userId: string, canvasId: string) {
      return ownsCanvas(db, userId, canvasId);
    },
    async count(userId: string): Promise<number> {
      const [row] = await db
        .select({ n: count() })
        .from(canvases)
        .where(eq(canvases.userId, userId));
      return row?.n ?? 0;
    },
    /** `limit` (FR-02.1) is checked under a lock on the user row: throws RepositoryConflict. */
    async create(
      userId: string,
      input: {
        name: string;
        kind?: 'dashboard' | 'board';
        columns?: number;
        cellHeight?: number;
      },
      options: { limit?: number } = {},
    ): Promise<Canvas> {
      return db.transaction(async (tx) => {
        if (options.limit !== undefined) {
          await lockUser(tx, userId);
          const [n] = await tx
            .select({ n: count() })
            .from(canvases)
            .where(eq(canvases.userId, userId));
          if ((n?.n ?? 0) >= options.limit) throw new RepositoryConflict('limit_reached');
        }
        const [last] = await tx
          .select({ p: max(canvases.position) })
          .from(canvases)
          .where(eq(canvases.userId, userId));
        const [row] = await tx
          .insert(canvases)
          .values({
            userId,
            name: input.name,
            kind: input.kind,
            columns: input.columns,
            cellHeight: input.cellHeight,
            position: (last?.p ?? -1) + 1,
          })
          .returning();
        if (row === undefined) throw new Error('insert returned nothing');
        return row;
      });
    },
    /**
     * One transaction. A `columns` change is refused (RepositoryConflict 'layout_invalid') when an
     * instance would end past the new right edge, and bumps `layout_version`, so a layout validated
     * against the old column count can't be applied afterwards (FR-02.2, OQ-28). `position` is a
     * target index (OQ-32). A kind change (FR-03.7) bumps it too; becoming a dashboard is refused
     * the same way unless every pane fits the columns from 0, 0, and drops the sections. On a
     * board the columns have no edge to check.
     */
    async update(
      userId: string,
      canvasId: string,
      patch: {
        name?: string | undefined;
        columns?: number | undefined;
        cellHeight?: number | undefined;
        position?: number | undefined;
        kind?: 'dashboard' | 'board' | undefined;
      },
    ): Promise<Canvas | undefined> {
      return db.transaction(async (tx) => {
        // Lock order: user row, then canvas rows. A reorder locks every canvas of the user, so
        // without the user lock first two concurrent reorders could deadlock.
        if (patch.position !== undefined) await lockUser(tx, userId);
        const canvas = await ownsCanvas(tx, userId, canvasId, true);
        if (canvas === undefined) return undefined;
        const { position, ...fields } = patch;
        const columnsChanged = fields.columns !== undefined && fields.columns !== canvas.columns;
        const kind = fields.kind ?? canvas.kind;
        const kindChanged = kind !== canvas.kind;
        if (kind === 'dashboard' && (columnsChanged || kindChanged)) {
          const [edge] = await tx
            .select({
              right: sql<number>`coalesce(max(${instances.x} + ${instances.w}), 0)::int`,
              left: sql<number>`coalesce(min(least(${instances.x}, ${instances.y})), 0)::int`,
            })
            .from(instances)
            .where(eq(instances.canvasId, canvasId));
          if ((edge?.right ?? 0) > (fields.columns ?? canvas.columns) || (edge?.left ?? 0) < 0)
            throw new RepositoryConflict('layout_invalid');
        }
        await tx
          .update(canvases)
          .set({
            ...fields,
            ...(kindChanged && kind === 'dashboard' ? { sections: [] } : {}),
            ...(columnsChanged || kindChanged
              ? { layoutVersion: sql`${canvases.layoutVersion} + 1` }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(canvases.id, canvasId));
        if (position !== undefined) await moveCanvas(tx, userId, canvasId, position);
        return ownsCanvas(tx, userId, canvasId);
      });
    },
    /**
     * FR-23.2, FR-23.3: how the canvas's panes open their extended views, and the placements whose
     * extended view is switched off.
     */
    async view(
      userId: string,
      canvasId: string,
    ): Promise<{ opens: Canvas['extendedOpens']; off: string[] } | undefined> {
      const canvas = await ownsCanvas(db, userId, canvasId);
      if (canvas === undefined) return undefined;
      const rows = await db
        .select({ id: instances.id })
        .from(instances)
        .where(and(eq(instances.canvasId, canvasId), eq(instances.extendedOff, true)));
      return { opens: canvas.extendedOpens, off: rows.map((r) => r.id).sort() };
    },
    /**
     * Sets either or both. `panes` is placement id → on; an id that is not on this canvas changes
     * nothing. False when the canvas isn't the user's.
     */
    async setView(
      userId: string,
      canvasId: string,
      patch: {
        opens?: Canvas['extendedOpens'] | undefined;
        panes?: Readonly<Record<string, boolean>> | undefined;
      },
    ): Promise<boolean> {
      return db.transaction(async (tx) => {
        const canvas = await ownsCanvas(tx, userId, canvasId, true);
        if (canvas === undefined) return false;
        if (patch.opens !== undefined)
          await tx
            .update(canvases)
            .set({ extendedOpens: patch.opens, updatedAt: new Date() })
            .where(eq(canvases.id, canvasId));
        for (const [instanceId, on] of Object.entries(patch.panes ?? {}))
          await tx
            .update(instances)
            .set({ extendedOff: !on, updatedAt: new Date() })
            .where(and(eq(instances.id, instanceId), eq(instances.canvasId, canvasId)));
        return true;
      });
    },
    /** OQ-32: move to index `to`; the user's canvases are renumbered 0..n-1 in one transaction. */
    async move(userId: string, canvasId: string, to: number): Promise<boolean> {
      return db.transaction(async (tx) => {
        await lockUser(tx, userId);
        return moveCanvas(tx, userId, canvasId, to);
      });
    },
    /** Locks the user row first: ON DELETE SET NULL may update users.last_canvas_id. */
    async remove(userId: string, canvasId: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        await lockUser(tx, userId);
        const rows = await tx
          .delete(canvases)
          .where(and(eq(canvases.id, canvasId), eq(canvases.userId, userId)))
          .returning({ id: canvases.id });
        return rows.length === 1;
      });
    },
  };
}

export function panesRepository(db: Db) {
  const usages = (tx: DbOrTx, userId: string, paneId: string) =>
    tx
      .selectDistinct({ canvasId: canvases.id, canvasName: canvases.name })
      .from(instances)
      .innerJoin(canvases, eq(canvases.id, instances.canvasId))
      .where(and(eq(instances.paneId, paneId), eq(canvases.userId, userId)))
      .orderBy(asc(canvases.name));

  return {
    async list(userId: string) {
      return db
        .select({
          id: panes.id,
          name: panes.name,
          latestVersionNumber: panes.latestVersionNumber,
          gallerySlug: panes.gallerySlug,
          listingId: panes.listingId,
          listingVersion: panes.listingVersion,
          updatedAt: panes.updatedAt,
          usedOnCanvases: sql<number>`(select count(distinct i.canvas_id)::int from instances i where i.pane_id = "panes"."id")`,
        })
        .from(panes)
        .where(eq(panes.userId, userId))
        .orderBy(desc(panes.updatedAt));
    },
    /** OQ-116: every canvas each of the user's panes is on, for My panes. */
    async places(userId: string) {
      return db
        .selectDistinct({ paneId: panes.id, canvasId: canvases.id, canvasName: canvases.name })
        .from(instances)
        .innerJoin(panes, eq(panes.id, instances.paneId))
        .innerJoin(canvases, eq(canvases.id, instances.canvasId))
        .where(and(eq(panes.userId, userId), eq(canvases.userId, userId)))
        .orderBy(asc(canvases.name));
    },
    get(userId: string, paneId: string) {
      return ownsPane(db, userId, paneId);
    },
    /** The user's panes among `paneIds` (another user's are simply missing, SEC-11). */
    async getMany(userId: string, paneIds: readonly string[]): Promise<Pane[]> {
      if (paneIds.length === 0) return [];
      return db
        .select()
        .from(panes)
        .where(and(eq(panes.userId, userId), inArray(panes.id, [...paneIds])));
    },
    async count(userId: string): Promise<number> {
      const [row] = await db.select({ n: count() }).from(panes).where(eq(panes.userId, userId));
      return row?.n ?? 0;
    },
    /**
     * `limit` (FR-04.9) is checked under a lock on the user row: throws RepositoryConflict.
     * With `version`, the draft is also saved as version 1 in the same transaction (a Gallery
     * pane, FR-13.3), so a pane never exists without it.
     */
    async create(
      userId: string,
      input: {
        name: string;
        html: string;
        css: string;
        js: string;
        manifestText: string;
        gallerySlug?: string;
      },
      options: {
        limit?: number;
        version?: { manifest: unknown; contentHash: string; sizeBytes: number };
      } = {},
    ): Promise<Pane> {
      return db.transaction(async (tx) => {
        if (options.limit !== undefined) {
          await lockUser(tx, userId);
          const [n] = await tx.select({ n: count() }).from(panes).where(eq(panes.userId, userId));
          if ((n?.n ?? 0) >= options.limit) throw new RepositoryConflict('limit_reached');
        }
        const [row] = await tx
          .insert(panes)
          .values({
            userId,
            name: input.name,
            draftHtml: input.html,
            draftCss: input.css,
            draftJs: input.js,
            draftManifest: { raw: input.manifestText },
            gallerySlug: input.gallerySlug ?? null,
            latestVersionNumber: options.version === undefined ? null : 1,
          })
          .returning();
        if (row === undefined) throw new Error('insert returned nothing');
        if (options.version !== undefined)
          await tx.insert(paneVersions).values({
            paneId: row.id,
            number: 1,
            html: input.html,
            css: input.css,
            js: input.js,
            ...options.version,
          });
        return row;
      });
    },
    /**
     * FR-04.10 import: every pane, and the version 1 of those that have one, in one transaction.
     * `limit` counts them all at once under the user lock, so an import that doesn't fit adds
     * nothing (RepositoryConflict 'limit_reached').
     */
    async createMany(
      userId: string,
      inputs: readonly {
        name: string;
        html: string;
        css: string;
        js: string;
        manifestText: string;
        gallerySlug: string | null;
        version: { manifest: unknown; contentHash: string; sizeBytes: number } | null;
      }[],
      options: { limit: number },
    ): Promise<Pane[]> {
      return db.transaction(async (tx) => {
        await lockUser(tx, userId);
        const [n] = await tx.select({ n: count() }).from(panes).where(eq(panes.userId, userId));
        if ((n?.n ?? 0) + inputs.length > options.limit)
          throw new RepositoryConflict('limit_reached');
        const rows: Pane[] = [];
        for (const input of inputs) {
          const [row] = await tx
            .insert(panes)
            .values({
              userId,
              name: input.name,
              draftHtml: input.html,
              draftCss: input.css,
              draftJs: input.js,
              draftManifest: { raw: input.manifestText },
              gallerySlug: input.gallerySlug,
              // SEC-32: a file's code is someone else's, whatever Gallery pane it names.
              imported: true,
              latestVersionNumber: input.version === null ? null : 1,
            })
            .returning();
          if (row === undefined) throw new Error('insert returned nothing');
          if (input.version !== null)
            await tx.insert(paneVersions).values({
              paneId: row.id,
              number: 1,
              html: input.html,
              css: input.css,
              js: input.js,
              ...input.version,
            });
          rows.push(row);
        }
        return rows;
      });
    },
    async rename(userId: string, paneId: string, name: string) {
      const [row] = await db
        .update(panes)
        .set({ name, updatedAt: new Date() })
        .where(and(eq(panes.id, paneId), eq(panes.userId, userId)))
        .returning();
      return row;
    },
    /**
     * LR-59: an agent changed the pane's code; the editor preview's keys are disconnected, so the
     * new code never runs with them before the user has seen it.
     */
    async clearPreviewBindings(userId: string, paneId: string): Promise<void> {
      await db.execute(sql`
        delete from preview_bindings b using panes p
        where p.id = b.pane_id and p.id = ${paneId} and p.user_id = ${userId}`);
    },
    /** LR-59: whether any placement of the pane has one of the user's keys connected. */
    async hasBoundKeys(userId: string, paneId: string): Promise<boolean> {
      const [row] = await db
        .select({ n: count() })
        .from(instanceSecretBindings)
        .innerJoin(instances, eq(instances.id, instanceSecretBindings.instanceId))
        .innerJoin(panes, eq(panes.id, instances.paneId))
        .where(and(eq(instances.paneId, paneId), eq(panes.userId, userId)));
      return (row?.n ?? 0) > 0;
    },
    /** LR-64: the hosts a pane someone else wrote may change things at. False: not theirs. */
    async setWriteHosts(
      userId: string,
      paneId: string,
      hosts: readonly string[],
    ): Promise<boolean> {
      const rows = await db
        .update(panes)
        .set({ writeHosts: [...hosts], updatedAt: new Date() })
        .where(and(eq(panes.id, paneId), eq(panes.userId, userId)))
        .returning({ id: panes.id });
      return rows.length === 1;
    },
    /** LR-62 (SEC-32): the pane's code is someone else's (a file's, an agent's). */
    async markImported(userId: string, paneId: string): Promise<void> {
      await db
        .update(panes)
        .set({ imported: true })
        .where(and(eq(panes.id, paneId), eq(panes.userId, userId)));
    },
    /** FR-04.3 autosave. The manifest is stored as the exact editor text (OQ-26). */
    /**
     * `basedOn` (LR-71): save only if the stored draft is still that one (its draftUpdatedAt, or
     * null for none yet); undefined saves whatever is there. Undefined result: no such pane of
     * the user's, or the draft changed since `basedOn`.
     */
    async saveDraft(
      userId: string,
      paneId: string,
      draft: { html: string; css: string; js: string; manifestText: string },
      basedOn?: Date | null,
    ) {
      const now = new Date();
      const same =
        basedOn === undefined
          ? undefined
          : basedOn === null
            ? isNull(panes.draftUpdatedAt)
            : eq(panes.draftUpdatedAt, basedOn);
      const [row] = await db
        .update(panes)
        .set({
          draftHtml: draft.html,
          draftCss: draft.css,
          draftJs: draft.js,
          draftManifest: { raw: draft.manifestText },
          draftUpdatedAt: now,
          updatedAt: now,
        })
        .where(and(eq(panes.id, paneId), eq(panes.userId, userId), same))
        .returning();
      return row;
    },
    usages(userId: string, paneId: string) {
      return usages(db, userId, paneId);
    },
    /** FR-04.8: refuses (and lists the canvases) while any instance uses the pane. */
    async remove(
      userId: string,
      paneId: string,
    ): Promise<
      | { deleted: true }
      | { deleted: false; reason: 'not_found' }
      | { deleted: false; reason: 'in_use'; canvases: { canvasId: string; canvasName: string }[] }
    > {
      try {
        return await db.transaction(async (tx) => {
          if ((await ownsPane(tx, userId, paneId, true)) === undefined)
            return { deleted: false, reason: 'not_found' } as const;
          const used = await usages(tx, userId, paneId);
          if (used.length > 0) return { deleted: false, reason: 'in_use', canvases: used } as const;
          await tx.delete(panes).where(eq(panes.id, paneId));
          return { deleted: true } as const;
        });
      } catch (e) {
        // An instance was added concurrently: the RESTRICT foreign key had the final word.
        if (!isFkViolation(e)) throw e;
        return { deleted: false, reason: 'in_use', canvases: await usages(db, userId, paneId) };
      }
    },
  };
}

/** LR-52: saved versions kept per pane, newest first (pinned ones are kept besides). */
export const VERSIONS_KEPT = 50;

export function versionsRepository(db: Db) {
  return {
    async list(userId: string, paneId: string) {
      return db
        .select({
          number: paneVersions.number,
          createdAt: paneVersions.createdAt,
          sizeBytes: paneVersions.sizeBytes,
          contentHash: paneVersions.contentHash,
        })
        .from(paneVersions)
        .innerJoin(panes, eq(panes.id, paneVersions.paneId))
        .where(and(eq(paneVersions.paneId, paneId), eq(panes.userId, userId)))
        .orderBy(desc(paneVersions.number));
    },
    async get(userId: string, paneId: string, number: number): Promise<PaneVersion | undefined> {
      const [row] = await db
        .select({ v: paneVersions })
        .from(paneVersions)
        .innerJoin(panes, eq(panes.id, paneVersions.paneId))
        .where(
          and(
            eq(paneVersions.paneId, paneId),
            eq(paneVersions.number, number),
            eq(panes.userId, userId),
          ),
        );
      return row?.v;
    },
    async latest(userId: string, paneId: string): Promise<PaneVersion | undefined> {
      const [row] = await db
        .select({ v: paneVersions })
        .from(paneVersions)
        .innerJoin(panes, eq(panes.id, paneVersions.paneId))
        .where(and(eq(paneVersions.paneId, paneId), eq(panes.userId, userId)))
        .orderBy(desc(paneVersions.number))
        .limit(1);
      return row?.v;
    },
    /**
     * Appends v(n+1) and moves the pane's latest pointer, serialised per pane (row lock). If the
     * latest version already has `contentHash`, it is returned with `created: false` instead
     * (FR-04.6; only the latest is compared, OQ-27).
     */
    async create(
      userId: string,
      paneId: string,
      input: {
        html: string;
        css: string;
        js: string;
        manifest: unknown;
        contentHash: string;
        sizeBytes: number;
      },
    ): Promise<(PaneVersion & { created: boolean }) | undefined> {
      return db.transaction(async (tx) => {
        const pane = await ownsPane(tx, userId, paneId, true);
        if (pane === undefined) return undefined;
        if (pane.latestVersionNumber !== null) {
          const [latest] = await tx
            .select()
            .from(paneVersions)
            .where(
              and(
                eq(paneVersions.paneId, paneId),
                eq(paneVersions.number, pane.latestVersionNumber),
              ),
            );
          if (latest?.contentHash === input.contentHash) return { ...latest, created: false };
        }
        const number = (pane.latestVersionNumber ?? 0) + 1;
        const [row] = await tx
          .insert(paneVersions)
          .values({ paneId, number, ...input })
          .returning();
        await tx
          .update(panes)
          .set({ latestVersionNumber: number, updatedAt: new Date() })
          .where(eq(panes.id, paneId));
        // LR-52: only the newest VERSIONS_KEPT are kept, and any a placed pane is pinned to.
        await tx.execute(sql`
          delete from pane_versions v
          where v.pane_id = ${paneId}
            and v.number <= ${number - VERSIONS_KEPT}
            and not exists (
              select 1 from instances i
              where i.pane_id = ${paneId} and i.pinned_version_number = v.number
            )`);
        if (row === undefined) throw new Error('insert returned nothing');
        return { ...row, created: true };
      });
    },
  };
}

export type LayoutResult =
  | { status: 'ok'; layoutVersion: number }
  | { status: 'not_found' }
  | { status: 'conflict'; layoutVersion: number }
  | { status: 'mismatch' };

export function instancesRepository(db: Db) {
  return {
    async listByCanvas(userId: string, canvasId: string) {
      return db
        .select({
          instance: instances,
          paneName: panes.name,
          latestVersionNumber: panes.latestVersionNumber,
          /**
           * Set for a Marketplace copy (FR-15), which is never shown on a read-only link (SEC-26,
           * FR-17.4). The version, not the listing's id: that is null once the listing is gone.
           */
          listingVersion: panes.listingVersion,
          /** Manifest of the effective (latest) version: its size limits apply (FR-03.3). */
          manifest: paneVersions.manifest,
        })
        .from(instances)
        .innerJoin(canvases, eq(canvases.id, instances.canvasId))
        .innerJoin(panes, eq(panes.id, instances.paneId))
        .leftJoin(
          paneVersions,
          and(
            eq(paneVersions.paneId, panes.id),
            eq(paneVersions.number, panes.latestVersionNumber),
          ),
        )
        .where(and(eq(instances.canvasId, canvasId), eq(canvases.userId, userId)))
        .orderBy(asc(instances.y), asc(instances.x), asc(instances.id));
    },
    /**
     * The manifest of the version each instance on a canvas runs (FR-04.7: pinned, else the
     * pane's latest), in one query and without the code (LR-69). Instances whose version is
     * missing are left out.
     */
    async manifestsByCanvas(
      userId: string,
      canvasId: string,
    ): Promise<{ instanceId: string; manifest: unknown }[]> {
      return db
        .select({ instanceId: instances.id, manifest: paneVersions.manifest })
        .from(instances)
        .innerJoin(canvases, eq(canvases.id, instances.canvasId))
        .innerJoin(panes, eq(panes.id, instances.paneId))
        .innerJoin(
          paneVersions,
          and(
            eq(paneVersions.paneId, panes.id),
            eq(
              paneVersions.number,
              sql`coalesce(${instances.pinnedVersionNumber}, ${panes.latestVersionNumber})`,
            ),
          ),
        )
        .where(and(eq(instances.canvasId, canvasId), eq(canvases.userId, userId)));
    },
    async get(userId: string, instanceId: string) {
      const [row] = await db
        .select({ instance: instances, canvas: canvases, pane: panes })
        .from(instances)
        .innerJoin(canvases, eq(canvases.id, instances.canvasId))
        .innerJoin(panes, eq(panes.id, instances.paneId))
        .where(and(eq(instances.id, instanceId), eq(canvases.userId, userId)));
      return row;
    },
    async countOnCanvas(userId: string, canvasId: string): Promise<number> {
      const [row] = await db
        .select({ n: count() })
        .from(instances)
        .innerJoin(canvases, eq(canvases.id, instances.canvasId))
        .where(and(eq(instances.canvasId, canvasId), eq(canvases.userId, userId)));
      return row?.n ?? 0;
    },
    /**
     * Both the canvas and the pane must belong to the user. Bumps the layout version (OQ-28).
     * Under the canvas lock: `limit` (FR-03.6) → RepositoryConflict 'limit_reached';
     * `expectedLayoutVersion` (the version the position was computed against) differing →
     * 'layout_conflict', so two concurrent adds can't land on the same free spot.
     */
    async create(
      userId: string,
      canvasId: string,
      input: {
        paneId: string;
        x: number;
        y: number;
        w: number;
        h: number;
        props?: Record<string, unknown>;
      },
      options: { limit?: number; expectedLayoutVersion?: number } = {},
    ): Promise<Instance | undefined> {
      // The pane may be deleted concurrently: its RESTRICT/FK check then fails the insert.
      return db
        .transaction(async (tx) => {
          const canvas = await ownsCanvas(tx, userId, canvasId, true);
          if (canvas === undefined) return undefined;
          if ((await ownsPane(tx, userId, input.paneId)) === undefined) return undefined;
          if (
            options.expectedLayoutVersion !== undefined &&
            canvas.layoutVersion !== options.expectedLayoutVersion
          )
            throw new RepositoryConflict('layout_conflict');
          if (options.limit !== undefined) {
            const [n] = await tx
              .select({ n: count() })
              .from(instances)
              .where(eq(instances.canvasId, canvasId));
            if ((n?.n ?? 0) >= options.limit) throw new RepositoryConflict('limit_reached');
          }
          const [row] = await tx
            .insert(instances)
            .values({ canvasId, ...input, props: input.props ?? {} })
            .returning();
          await bumpLayout(tx, canvasId);
          return row;
        })
        .catch((e: unknown) => {
          if (isFkViolation(e)) return undefined;
          throw e;
        });
    },
    async updateProps(userId: string, instanceId: string, props: Record<string, unknown>) {
      if ((await ownedInstance(db, userId, instanceId)) === undefined) return undefined;
      const [row] = await db
        .update(instances)
        .set({ props, updatedAt: new Date() })
        .where(eq(instances.id, instanceId))
        .returning();
      return row;
    },
    async remove(userId: string, instanceId: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const owned = await ownedInstance(tx, userId, instanceId);
        if (owned === undefined) return false;
        await ownsCanvas(tx, userId, owned.canvasId, true);
        await tx.delete(instances).where(eq(instances.id, instanceId));
        await bumpLayout(tx, owned.canvasId);
        return true;
      });
    },
    /**
     * LR-59 (OQ-114): the user saved a version of the pane in the app, or accepted a seller's
     * update after seeing what it adds: its placements with keys move to the newest version.
     * Placements without keys follow the newest version anyway (no pin); a pin set otherwise (the
     * data model allows one, FR-04.7) is left alone.
     */
    async followLatest(userId: string, paneId: string): Promise<void> {
      await db.execute(sql`
        update instances i set pinned_version_number = p.latest_version_number
        from panes p
        where p.id = i.pane_id and p.id = ${paneId} and p.user_id = ${userId}
          and i.pinned_version_number is not null and p.latest_version_number is not null
          and exists (select 1 from instance_secret_bindings b where b.instance_id = i.id)`);
    },
    /**
     * LR-59: the user accepts the pane's newest version for a placement with keys, having seen
     * what it adds. `version` is the one they saw: false when it isn't the newest any more, the
     * placement has no pin, or it isn't theirs.
     */
    async acceptVersion(userId: string, instanceId: string, version: number): Promise<boolean> {
      const rows = await db.execute(sql`
        update instances i set pinned_version_number = ${version}
        from panes p, canvases c
        where i.id = ${instanceId} and p.id = i.pane_id and c.id = i.canvas_id
          and c.user_id = ${userId} and p.latest_version_number = ${version}
          and i.pinned_version_number is not null
        returning i.id`);
      return (rows.rowCount ?? 0) === 1;
    },
    /**
     * Atomic layout save with optimistic concurrency (FR-03.4, OQ-28). `items` must list exactly
     * the canvas's instances. Geometry rules are validated by the caller (@dotpane/shared).
     */
    async applyLayout(
      userId: string,
      canvasId: string,
      expectedVersion: number,
      items: readonly { instanceId: string; x: number; y: number; w: number; h: number }[],
      /** A board's sections, replaced in the same transaction (FR-03.10); undefined keeps them. */
      sections?: readonly Section[],
    ): Promise<LayoutResult> {
      return db.transaction(async (tx) => {
        const canvas = await ownsCanvas(tx, userId, canvasId, true);
        if (canvas === undefined) return { status: 'not_found' };
        if (canvas.layoutVersion !== expectedVersion)
          return { status: 'conflict', layoutVersion: canvas.layoutVersion };
        const current = await tx
          .select({ id: instances.id })
          .from(instances)
          .where(eq(instances.canvasId, canvasId));
        const want = new Set(items.map((i) => i.instanceId));
        if (
          want.size !== items.length ||
          want.size !== current.length ||
          current.some((c) => !want.has(c.id))
        ) {
          return { status: 'mismatch' };
        }
        const now = new Date();
        for (const item of items) {
          await tx
            .update(instances)
            .set({ x: item.x, y: item.y, w: item.w, h: item.h, updatedAt: now })
            .where(eq(instances.id, item.instanceId));
        }
        if (sections !== undefined)
          await tx
            .update(canvases)
            .set({ sections: [...sections] })
            .where(eq(canvases.id, canvasId));
        return { status: 'ok', layoutVersion: await bumpLayout(tx, canvasId) };
      });
    },
  };
}

export function bindingsRepository(db: Db) {
  return {
    async listForInstance(userId: string, instanceId: string) {
      return db
        .select({ slot: instanceSecretBindings.slot, secretId: instanceSecretBindings.secretId })
        .from(instanceSecretBindings)
        .innerJoin(instances, eq(instances.id, instanceSecretBindings.instanceId))
        .innerJoin(canvases, eq(canvases.id, instances.canvasId))
        .where(and(eq(instanceSecretBindings.instanceId, instanceId), eq(canvases.userId, userId)));
    },
    /** Every binding of every instance on a canvas (the canvas view, FR-05.2). */
    async listForCanvas(userId: string, canvasId: string) {
      return db
        .select({
          instanceId: instanceSecretBindings.instanceId,
          slot: instanceSecretBindings.slot,
          secretId: instanceSecretBindings.secretId,
        })
        .from(instanceSecretBindings)
        .innerJoin(instances, eq(instances.id, instanceSecretBindings.instanceId))
        .innerJoin(canvases, eq(canvases.id, instances.canvasId))
        .where(and(eq(instances.canvasId, canvasId), eq(canvases.userId, userId)))
        .orderBy(asc(instanceSecretBindings.slot));
    },
    /** null unbinds. False when the instance or any secret is not the user's (nothing changes). */
    async setForInstance(userId: string, instanceId: string, slots: SlotMap): Promise<boolean> {
      return db.transaction(async (tx) => {
        if ((await ownedInstance(tx, userId, instanceId)) === undefined) return false;
        const ids = Object.values(slots).filter((v): v is string => v !== null);
        if (!(await ownsSecrets(tx, userId, ids))) return false;
        for (const [slot, secretId] of Object.entries(slots)) {
          await tx
            .delete(instanceSecretBindings)
            .where(
              and(
                eq(instanceSecretBindings.instanceId, instanceId),
                eq(instanceSecretBindings.slot, slot),
              ),
            );
          if (secretId !== null)
            await tx.insert(instanceSecretBindings).values({ instanceId, slot, secretId });
        }
        // LR-59 (OQ-114): a placement with keys runs the version they were connected to until the
        // user accepts a newer one; with none left, it follows the newest version again.
        await tx.execute(sql`
          update instances i set pinned_version_number = case
            when exists (select 1 from instance_secret_bindings b where b.instance_id = i.id)
              then coalesce(i.pinned_version_number, p.latest_version_number)
            else null end
          from panes p
          where p.id = i.pane_id and i.id = ${instanceId}`);
        return true;
      });
    },
    async listForPreview(userId: string, paneId: string) {
      return db
        .select({ slot: previewBindings.slot, secretId: previewBindings.secretId })
        .from(previewBindings)
        .innerJoin(panes, eq(panes.id, previewBindings.paneId))
        .where(and(eq(previewBindings.paneId, paneId), eq(panes.userId, userId)));
    },
    async setForPreview(userId: string, paneId: string, slots: SlotMap): Promise<boolean> {
      return db.transaction(async (tx) => {
        if ((await ownsPane(tx, userId, paneId)) === undefined) return false;
        const ids = Object.values(slots).filter((v): v is string => v !== null);
        if (!(await ownsSecrets(tx, userId, ids))) return false;
        for (const [slot, secretId] of Object.entries(slots)) {
          await tx
            .delete(previewBindings)
            .where(and(eq(previewBindings.paneId, paneId), eq(previewBindings.slot, slot)));
          if (secretId !== null)
            await tx.insert(previewBindings).values({ paneId, slot, secretId });
        }
        return true;
      });
    },
  };
}

export function secretsRepository(db: Db) {
  return {
    /** FR-08.3. Never selects the ciphertext. */
    async list(userId: string) {
      return db
        .select({
          id: secrets.id,
          name: secrets.name,
          hint: secrets.hint,
          weak: secrets.weak,
          allowedHosts: secrets.allowedHosts,
          placement: secrets.placement,
          lastUsedAt: secrets.lastUsedAt,
          createdAt: secrets.createdAt,
          bindingCount: sql<number>`(select count(*)::int from instance_secret_bindings b where b.secret_id = "secrets"."id")`,
        })
        .from(secrets)
        .where(eq(secrets.userId, userId))
        .orderBy(asc(secrets.name));
    },
    async get(userId: string, secretId: string): Promise<Secret | undefined> {
      const [row] = await db
        .select()
        .from(secrets)
        .where(and(eq(secrets.id, secretId), eq(secrets.userId, userId)));
      return row;
    },
    async getMany(userId: string, secretIds: readonly string[]): Promise<Secret[]> {
      if (secretIds.length === 0) return [];
      return db
        .select()
        .from(secrets)
        .where(and(eq(secrets.userId, userId), inArray(secrets.id, [...secretIds])));
    },
    async count(userId: string): Promise<number> {
      const [row] = await db.select({ n: count() }).from(secrets).where(eq(secrets.userId, userId));
      return row?.n ?? 0;
    },
    /**
     * The id is chosen by the caller: it is part of the AAD the value was encrypted with (SEC-16).
     * `limit` (FR-08.5) is checked under a lock on the user row: throws RepositoryConflict.
     */
    async create(
      userId: string,
      input: {
        id: string;
        name: string;
        iv: Buffer;
        ciphertext: Buffer;
        authTag: Buffer;
        hint: string;
        weak?: boolean;
        allowedHosts: string[];
        placement?: 'header' | 'anywhere';
      },
      options: { limit?: number } = {},
    ): Promise<Secret> {
      return db.transaction(async (tx) => {
        if (options.limit !== undefined) {
          await lockUser(tx, userId);
          const [n] = await tx
            .select({ n: count() })
            .from(secrets)
            .where(eq(secrets.userId, userId));
          if ((n?.n ?? 0) >= options.limit) throw new RepositoryConflict('limit_reached');
        }
        const [row] = await tx
          .insert(secrets)
          .values({ userId, ...input })
          .returning();
        if (row === undefined) throw new Error('insert returned nothing');
        return row;
      });
    },
    async update(
      userId: string,
      secretId: string,
      patch: {
        iv?: Buffer;
        ciphertext?: Buffer;
        authTag?: Buffer;
        hint?: string;
        weak?: boolean;
        allowedHosts?: string[];
        placement?: 'header' | 'anywhere';
      },
    ): Promise<Secret | undefined> {
      const [row] = await db
        .update(secrets)
        .set({ ...patch, updatedAt: new Date() })
        .where(and(eq(secrets.id, secretId), eq(secrets.userId, userId)))
        .returning();
      return row;
    },
    async remove(userId: string, secretId: string): Promise<boolean> {
      const rows = await db
        .delete(secrets)
        .where(and(eq(secrets.id, secretId), eq(secrets.userId, userId)))
        .returning({ id: secrets.id });
      return rows.length === 1;
    },
    /** FR-08.4: which panes on which canvases stop working if this secret goes. */
    async usages(userId: string, secretId: string) {
      return db
        .selectDistinct({ paneName: panes.name, canvasId: canvases.id, canvasName: canvases.name })
        .from(instanceSecretBindings)
        .innerJoin(instances, eq(instances.id, instanceSecretBindings.instanceId))
        .innerJoin(canvases, eq(canvases.id, instances.canvasId))
        .innerJoin(panes, eq(panes.id, instances.paneId))
        .where(and(eq(instanceSecretBindings.secretId, secretId), eq(canvases.userId, userId)))
        .orderBy(asc(canvases.name), asc(panes.name));
    },
    /** OQ-116: every use of the user's secrets on a canvas, for the Keys page. */
    async usagesByUser(userId: string) {
      return db
        .selectDistinct({
          secretId: instanceSecretBindings.secretId,
          paneId: panes.id,
          paneName: panes.name,
          gallerySlug: panes.gallerySlug,
          canvasId: canvases.id,
          canvasName: canvases.name,
        })
        .from(instanceSecretBindings)
        .innerJoin(secrets, eq(secrets.id, instanceSecretBindings.secretId))
        .innerJoin(instances, eq(instances.id, instanceSecretBindings.instanceId))
        .innerJoin(canvases, eq(canvases.id, instances.canvasId))
        .innerJoin(panes, eq(panes.id, instances.paneId))
        .where(and(eq(secrets.userId, userId), eq(canvases.userId, userId)))
        .orderBy(asc(canvases.name), asc(panes.name));
    },
    async touchLastUsed(userId: string, secretIds: readonly string[], at: Date): Promise<number> {
      if (secretIds.length === 0) return 0;
      const rows = await db
        .update(secrets)
        .set({ lastUsedAt: at })
        .where(and(eq(secrets.userId, userId), inArray(secrets.id, [...secretIds])))
        .returning({ id: secrets.id });
      return rows.length;
    },
  };
}

export function storageRepository(db: Db) {
  const scope = (userId: string, instanceId: string) =>
    and(
      eq(instanceStorage.instanceId, instanceId),
      sql`exists (select 1 from instances i join canvases c on c.id = i.canvas_id where i.id = ${instanceId} and c.user_id = ${userId})`,
    );
  return {
    async keys(userId: string, instanceId: string): Promise<string[]> {
      const rows = await db
        .select({ key: instanceStorage.key })
        .from(instanceStorage)
        .where(scope(userId, instanceId))
        .orderBy(asc(instanceStorage.key));
      return rows.map((r) => r.key);
    },
    async get(userId: string, instanceId: string, key: string) {
      const [row] = await db
        .select({ value: instanceStorage.value })
        .from(instanceStorage)
        .where(and(scope(userId, instanceId), eq(instanceStorage.key, key)));
      return row;
    },
    async totals(userId: string, instanceId: string): Promise<{ keys: number; bytes: number }> {
      const [row] = await db
        .select({
          keys: count(),
          bytes: sql<number>`coalesce(sum(${instanceStorage.sizeBytes}), 0)::int`,
        })
        .from(instanceStorage)
        .where(scope(userId, instanceId));
      return { keys: row?.keys ?? 0, bytes: row?.bytes ?? 0 };
    },
    /**
     * Upsert. With `limits` (FR-09.2), the key count and total bytes the write would leave behind
     * are checked under a lock on the instance row: over either → RepositoryConflict.
     */
    async set(
      userId: string,
      instanceId: string,
      key: string,
      value: unknown,
      sizeBytes: number,
      limits?: { maxKeys: number; maxTotalBytes: number },
    ): Promise<boolean> {
      return db.transaction(async (tx) => {
        if ((await ownedInstance(tx, userId, instanceId, true)) === undefined) return false;
        if (limits !== undefined) {
          const [others] = await tx
            .select({
              keys: count(),
              bytes: sql<number>`coalesce(sum(${instanceStorage.sizeBytes}), 0)::int`,
            })
            .from(instanceStorage)
            .where(
              and(
                eq(instanceStorage.instanceId, instanceId),
                sql`${instanceStorage.key} <> ${key}`,
              ),
            );
          if (
            (others?.keys ?? 0) + 1 > limits.maxKeys ||
            (others?.bytes ?? 0) + sizeBytes > limits.maxTotalBytes
          )
            throw new RepositoryConflict('limit_reached');
        }
        // Drizzle sends a JS null as SQL NULL; the JSON value null must be stored as jsonb 'null'.
        const json = value === null ? sql`'null'::jsonb` : value;
        await tx
          .insert(instanceStorage)
          .values({ instanceId, key, value: json, sizeBytes })
          .onConflictDoUpdate({
            target: [instanceStorage.instanceId, instanceStorage.key],
            set: { value: json, sizeBytes, updatedAt: new Date() },
          });
        return true;
      });
    },
    async remove(userId: string, instanceId: string, key: string): Promise<boolean> {
      const rows = await db
        .delete(instanceStorage)
        .where(and(scope(userId, instanceId), eq(instanceStorage.key, key)))
        .returning({ key: instanceStorage.key });
      return rows.length === 1;
    },
  };
}

export type NewProxyLog = typeof proxyLogs.$inferInsert;

/** proxy_logs (TDD §8.2 step 13): templated URLs only (SEC-05). No FK, by design. */
function proxyLogsRepository(db: Db) {
  return {
    async insert(row: NewProxyLog): Promise<void> {
      await db.insert(proxyLogs).values(row);
    },

    /**
     * FR-10.1: the user's newest calls first, with the pane's name (null once the pane is
     * deleted, or for a call made from another user's pane id, which can't happen but is never
     * shown).
     */
    async recent(userId: string, limit: number) {
      return db
        .select({
          at: proxyLogs.createdAt,
          paneName: panes.name,
          method: proxyLogs.method,
          host: proxyLogs.host,
          urlTemplate: proxyLogs.urlTemplate,
          status: proxyLogs.status,
          errorCode: proxyLogs.errorCode,
          durationMs: proxyLogs.durationMs,
          cacheHit: proxyLogs.cacheHit,
        })
        .from(proxyLogs)
        .leftJoin(panes, and(eq(panes.id, proxyLogs.paneId), eq(panes.userId, userId)))
        .where(eq(proxyLogs.userId, userId))
        .orderBy(desc(proxyLogs.createdAt), desc(proxyLogs.id))
        .limit(limit);
    },
    /**
     * OQ-116: the user's calls since `since`, by pane, the busiest first. A pane's name and
     * Gallery slug only when the pane is still the user's (as `recent`); the rows of a deleted
     * pane keep their count under no name.
     */
    async byPane(userId: string, since: Date, limit: number) {
      const calls = sql<number>`(count(*) filter (where not ${proxyLogs.cacheHit}))::int`;
      const rows = await db
        .select({
          paneId: panes.id,
          paneName: panes.name,
          gallerySlug: panes.gallerySlug,
          calls,
          cacheHits: sql<number>`(count(*) filter (where ${proxyLogs.cacheHit}))::int`,
          firstAt: sql<string>`min(${proxyLogs.createdAt})`,
        })
        .from(proxyLogs)
        .leftJoin(panes, and(eq(panes.id, proxyLogs.paneId), eq(panes.userId, userId)))
        .where(and(eq(proxyLogs.userId, userId), gte(proxyLogs.createdAt, since)))
        .groupBy(panes.id, panes.name, panes.gallerySlug)
        .orderBy(desc(calls), asc(panes.name))
        .limit(limit);
      return rows.map((r) => ({ ...r, firstAt: new Date(r.firstAt) }));
    },
  };
}

/** MCP access tokens (FR-14, SEC-21), managed by their owner. Never returns the hash. */
export function accessTokensRepository(db: Db) {
  const listed = {
    id: accessTokens.id,
    name: accessTokens.name,
    prefix: accessTokens.prefix,
    scope: accessTokens.scope,
    createdAt: accessTokens.createdAt,
    expiresAt: accessTokens.expiresAt,
    lastUsedAt: accessTokens.lastUsedAt,
  };
  return {
    /** The user's tokens that haven't expired, newest first. */
    async list(userId: string, now: Date) {
      return db
        .select(listed)
        .from(accessTokens)
        .where(and(eq(accessTokens.userId, userId), gt(accessTokens.expiresAt, now)))
        .orderBy(desc(accessTokens.createdAt));
    },
    /** `limit` counts the user's unexpired tokens under the user lock: RepositoryConflict. */
    async create(
      userId: string,
      input: {
        name: string;
        tokenHash: string;
        prefix: string;
        scope: 'read' | 'build';
        expiresAt: Date;
      },
      options: { limit: number; now: Date },
    ) {
      return db.transaction(async (tx) => {
        await lockUser(tx, userId);
        const [n] = await tx
          .select({ n: count() })
          .from(accessTokens)
          .where(and(eq(accessTokens.userId, userId), gt(accessTokens.expiresAt, options.now)));
        if ((n?.n ?? 0) >= options.limit) throw new RepositoryConflict('limit_reached');
        const [row] = await tx
          .insert(accessTokens)
          .values({ userId, ...input })
          .returning(listed);
        if (row === undefined) throw new Error('insert returned nothing');
        return row;
      });
    },
    /** Revoking deletes the token; false when it isn't the user's. */
    async remove(userId: string, id: string): Promise<boolean> {
      const rows = await db
        .delete(accessTokens)
        .where(and(eq(accessTokens.id, id), eq(accessTokens.userId, userId)))
        .returning({ id: accessTokens.id });
      return rows.length === 1;
    },
    /** The user's latest MCP calls and token changes, from the audit log, newest first. */
    async activity(userId: string, limit: number) {
      return db
        .select({
          action: auditLog.action,
          meta: auditLog.meta,
          createdAt: auditLog.createdAt,
        })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.userId, userId),
            inArray(auditLog.action, [
              'mcp.call',
              'token.create',
              'token.revoke',
              'oauth.grant',
              'oauth.revoke',
            ]),
          ),
        )
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        .limit(limit);
    },
  };
}

/** OAuth connections (FR-14.6), as their owner sees and ends them in Account. */
export function oauthGrantsRepository(db: Db) {
  return {
    /** The user's unexpired connections, newest first, with the client's name. */
    async list(userId: string, now: Date) {
      return db
        .select({
          id: oauthGrants.id,
          clientName: oauthClients.name,
          scope: oauthGrants.scope,
          createdAt: oauthGrants.createdAt,
          expiresAt: oauthGrants.expiresAt,
          lastUsedAt: oauthGrants.lastUsedAt,
        })
        .from(oauthGrants)
        .innerJoin(oauthClients, eq(oauthClients.id, oauthGrants.clientId))
        .where(and(eq(oauthGrants.userId, userId), gt(oauthGrants.expiresAt, now)))
        .orderBy(desc(oauthGrants.createdAt));
    },
    /** Disconnecting deletes the grant and every code and token of it; false if not the user's. */
    async remove(userId: string, id: string): Promise<boolean> {
      const rows = await db
        .delete(oauthGrants)
        .where(and(eq(oauthGrants.id, id), eq(oauthGrants.userId, userId)))
        .returning({ id: oauthGrants.id });
      return rows.length === 1;
    },
  };
}

export function createRepositories(db: Db) {
  return {
    users: usersRepository(db),
    canvases: canvasesRepository(db),
    panes: panesRepository(db),
    versions: versionsRepository(db),
    instances: instancesRepository(db),
    bindings: bindingsRepository(db),
    secrets: secretsRepository(db),
    storage: storageRepository(db),
    proxyLogs: proxyLogsRepository(db),
    accessTokens: accessTokensRepository(db),
    oauthGrants: oauthGrantsRepository(db),
  };
}

export type Repositories = ReturnType<typeof createRepositories>;
