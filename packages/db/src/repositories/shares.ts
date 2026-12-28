// Read-only links to a canvas (FR-17, OQ-103). The owner's functions are scoped by the session
// user (SEC-11); `shareById` is the one public lookup, used only after the token's HMAC checked.
import { and, eq } from 'drizzle-orm';

import type { Db } from '../client.ts';
import { canvases, canvasShares } from '../schema.ts';

export type CanvasShare = typeof canvasShares.$inferSelect;

/** The canvas's link, if it has one and the canvas is the user's. */
export async function shareForCanvas(
  db: Db,
  userId: string,
  canvasId: string,
): Promise<CanvasShare | undefined> {
  const [row] = await db
    .select()
    .from(canvasShares)
    .where(and(eq(canvasShares.userId, userId), eq(canvasShares.canvasId, canvasId)));
  return row;
}

/**
 * A new link for the user's canvas, replacing any old one (which stops working). undefined when
 * the canvas isn't the user's.
 */
export async function replaceShare(
  db: Db,
  userId: string,
  canvasId: string,
  blur: boolean,
  keys?: CanvasShare['keys'],
): Promise<CanvasShare | undefined> {
  return db.transaction(async (tx) => {
    const [canvas] = await tx
      .select({ id: canvases.id })
      .from(canvases)
      .where(and(eq(canvases.id, canvasId), eq(canvases.userId, userId)))
      .for('update');
    if (canvas === undefined) return undefined;
    // A new link keeps the old one's key choice unless told otherwise (FR-20.3).
    const [old] = await tx
      .delete(canvasShares)
      .where(eq(canvasShares.canvasId, canvasId))
      .returning({ keys: canvasShares.keys });
    const [row] = await tx
      .insert(canvasShares)
      .values({ userId, canvasId, blur, keys: keys ?? old?.keys ?? 'owner' })
      .returning();
    return row;
  });
}

export async function setShareBlur(
  db: Db,
  userId: string,
  canvasId: string,
  blur: boolean,
): Promise<CanvasShare | undefined> {
  const [row] = await db
    .update(canvasShares)
    .set({ blur })
    .where(and(eq(canvasShares.userId, userId), eq(canvasShares.canvasId, canvasId)))
    .returning();
  return row;
}

/** Whose keys the link's panes use (FR-20.3). undefined when the canvas has no link. */
export async function setShareKeys(
  db: Db,
  userId: string,
  canvasId: string,
  keys: CanvasShare['keys'],
): Promise<CanvasShare | undefined> {
  const [row] = await db
    .update(canvasShares)
    .set({ keys })
    .where(and(eq(canvasShares.userId, userId), eq(canvasShares.canvasId, canvasId)))
    .returning();
  return row;
}

/** Ends the canvas's link. True if there was one. */
export async function deleteShare(db: Db, userId: string, canvasId: string): Promise<boolean> {
  const rows = await db
    .delete(canvasShares)
    .where(and(eq(canvasShares.userId, userId), eq(canvasShares.canvasId, canvasId)))
    .returning({ id: canvasShares.id });
  return rows.length > 0;
}

/** The link with this id. Public: call it only for an id whose token's HMAC was verified. */
export async function shareById(db: Db, id: string): Promise<CanvasShare | undefined> {
  const [row] = await db.select().from(canvasShares).where(eq(canvasShares.id, id));
  return row;
}
