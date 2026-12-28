// Operator access to users' wrapped data keys, for `secrets:rewrap` (TDD §10.3). Deliberately not
// part of createRepositories: it works across users and is never reachable from a request.
import { and, asc, eq, gt, isNotNull, ne } from 'drizzle-orm';

import type { Db } from '../client.ts';
import { auditLog, users } from '../schema.ts';

export interface WrappedDataKey {
  userId: string;
  wrappedDek: string;
  kmsKeyId: string;
}

export function dataKeysRepository(db: Db) {
  return {
    /**
     * Users whose data key is wrapped by a key other than `currentKeyId`, in id order, after
     * `afterUserId` (keyset pagination: a user that fails is not fetched again in the same run).
     */
    async wrappedWithOtherKey(
      currentKeyId: string,
      limit: number,
      afterUserId?: string,
    ): Promise<WrappedDataKey[]> {
      const rows = await db
        .select({ userId: users.id, wrappedDek: users.wrappedDek, kmsKeyId: users.kmsKeyId })
        .from(users)
        .where(
          and(
            isNotNull(users.wrappedDek),
            isNotNull(users.kmsKeyId),
            ne(users.kmsKeyId, currentKeyId),
            afterUserId === undefined ? undefined : gt(users.id, afterUserId),
          ),
        )
        .orderBy(asc(users.id))
        .limit(limit);
      return rows.flatMap((r) =>
        r.wrappedDek === null || r.kmsKeyId === null
          ? []
          : [{ userId: r.userId, wrappedDek: r.wrappedDek, kmsKeyId: r.kmsKeyId }],
      );
    },
    /** LR-66: one audit row per rewrap run, with its counts and the key it wrapped with. */
    async recordRewrap(meta: {
      rewrapped: number;
      skipped: number;
      failed: number;
      keyId: string;
    }) {
      await db.insert(auditLog).values({ userId: null, action: 'secrets.rewrap', meta });
    },
    /**
     * Compare-and-set: replaces the wrapped key only if it is still `previous`, so a concurrent
     * change (or a second rewrap run) is never overwritten. True when this call replaced it.
     */
    async replace(
      previous: WrappedDataKey,
      wrappedDek: string,
      kmsKeyId: string,
    ): Promise<boolean> {
      const rows = await db
        .update(users)
        .set({ wrappedDek, kmsKeyId, updatedAt: new Date() })
        .where(and(eq(users.id, previous.userId), eq(users.wrappedDek, previous.wrappedDek)))
        .returning({ id: users.id });
      return rows.length === 1;
    },
  };
}
