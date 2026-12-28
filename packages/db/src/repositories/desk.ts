// The operator desk's log (FR-24.5): what operators decided, at the desk and from the commands,
// and who opened the desk. Read only; the rows are written where each decision is made.
import { desc, inArray } from 'drizzle-orm';

import type { Db } from '../client.ts';
import { auditLog } from '../schema.ts';

/** The actions only an operator takes. */
export const OPERATOR_ACTIONS = [
  'desk.unlock',
  'desk.refused',
  'wall.approve',
  'wall.reject',
  'wall.remove',
  'listing.approve',
  'listing.remove',
  'seller.block',
  'seller.unblock',
] as const;

export async function operatorLog(db: Db, limit: number) {
  return db
    .select({
      at: auditLog.createdAt,
      action: auditLog.action,
      targetId: auditLog.targetId,
      meta: auditLog.meta,
    })
    .from(auditLog)
    .where(inArray(auditLog.action, [...OPERATOR_ACTIONS]))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(limit);
}
