// Auth and account data access (TDD §12, FR-01). Unlike the resource repositories these are keyed
// by secrets the caller already holds (a token hash, a verified email, a GitHub id) or by the
// session user's own id, so they are not part of `createRepositories` / TC-IDOR-002. Every
// function takes a Db *or a transaction*, so sign-in can consume a link, create the user and the
// session atomically.
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';

import type { Db, DbOrTx } from '../client.ts';
import {
  type AUDIT_ACTIONS,
  accessTokens,
  auditLog,
  canvases,
  instances,
  invites,
  planGrants,
  magicLinks,
  oauthClients,
  oauthCodes,
  oauthGrants,
  oauthTokens,
  proxyLogs,
  sessions,
  usageMonthly,
  users,
} from '../schema.ts';

export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type AccessToken = typeof accessTokens.$inferSelect;
export type OAuthClient = typeof oauthClients.$inferSelect;
export type OAuthGrant = typeof oauthGrants.$inferSelect;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
export type Invite = typeof invites.$inferSelect;
export type PlanGrant = typeof planGrants.$inferSelect;

/** unique_violation */
export function isUniqueViolation(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  if ((e as { code?: unknown }).code === '23505') return true;
  return isUniqueViolation((e as { cause?: unknown }).cause);
}

export function authRepository(db: DbOrTx) {
  return {
    invites: {
      /** Idempotent. Returns true when the invite is new. */
      async add(email: string, invitedBy: string | null): Promise<boolean> {
        const rows = await db
          .insert(invites)
          .values({ email, invitedBy })
          .onConflictDoNothing()
          .returning({ email: invites.email });
        return rows.length === 1;
      },
      async remove(email: string): Promise<boolean> {
        const rows = await db
          .delete(invites)
          .where(eq(invites.email, email))
          .returning({ email: invites.email });
        return rows.length === 1;
      },
      list(): Promise<Invite[]> {
        return db.select().from(invites).orderBy(asc(invites.email));
      },
      async exists(email: string): Promise<boolean> {
        const [row] = await db
          .select({ email: invites.email })
          .from(invites)
          .where(eq(invites.email, email));
        return row !== undefined;
      },
      async markUsed(email: string, at: Date): Promise<void> {
        await db
          .update(invites)
          .set({ usedAt: at })
          .where(and(eq(invites.email, email), isNull(invites.usedAt)));
      },
    },

    /** Plans given without a subscription (FR-12.7), by address. */
    planGrants: {
      /**
       * Sets the address's plan, for good (`expiresAt` null) or until `expiresAt` (OQ-163);
       * returns what changed ('same' when it already had exactly that). A grant for good replaces
       * one that would end by itself (FR-16.8). A grant with an end never replaces one for good
       * ('permanent', nothing changes): an address has one grant, so when the timed one ended the
       * address would lose the plan it had for good as well.
       */
      async set(
        email: string,
        plan: 'pro' | 'max' | 'ultra',
        grantedBy: string | null,
        expiresAt: Date | null = null,
      ): Promise<'added' | 'changed' | 'same' | 'permanent'> {
        const [before] = await db
          .select({ plan: planGrants.plan, expiresAt: planGrants.expiresAt })
          .from(planGrants)
          .where(eq(planGrants.email, email));
        if (before !== undefined && expiresAt !== null && before.expiresAt === null)
          return 'permanent';
        if (before?.plan === plan && before.expiresAt?.getTime() === expiresAt?.getTime())
          return 'same';
        await db
          .insert(planGrants)
          .values({ email, plan, grantedBy, expiresAt })
          .onConflictDoUpdate({
            target: planGrants.email,
            set: { plan, grantedBy, expiresAt },
          });
        return before === undefined ? 'added' : 'changed';
      },
      async remove(email: string): Promise<boolean> {
        const rows = await db
          .delete(planGrants)
          .where(eq(planGrants.email, email))
          .returning({ email: planGrants.email });
        return rows.length === 1;
      },
      list(): Promise<PlanGrant[]> {
        return db.select().from(planGrants).orderBy(asc(planGrants.email));
      },
    },

    users: {
      async byId(userId: string): Promise<User | undefined> {
        const [row] = await db.select().from(users).where(eq(users.id, userId));
        return row;
      },
      async byEmail(email: string): Promise<User | undefined> {
        const [row] = await db.select().from(users).where(eq(users.email, email));
        return row;
      },
      async byGithubId(githubId: string): Promise<User | undefined> {
        const [row] = await db.select().from(users).where(eq(users.githubId, githubId));
        return row;
      },
      async create(values: {
        email: string;
        name?: string | null;
        avatarUrl?: string | null;
        githubId?: string | null;
      }): Promise<User> {
        const [row] = await db.insert(users).values(values).returning();
        if (row === undefined) throw new Error('user insert returned no row');
        return row;
      },
      /** Links only an unlinked user; a unique violation means the GitHub id is taken. */
      async linkGithub(userId: string, githubId: string, at: Date): Promise<boolean> {
        const rows = await db
          .update(users)
          .set({ githubId, updatedAt: at })
          .where(and(eq(users.id, userId), isNull(users.githubId)))
          .returning({ id: users.id });
        return rows.length === 1;
      },
    },

    magicLinks: {
      async create(values: {
        tokenHash: string;
        email: string;
        expiresAt: Date;
        requestIp: string | null;
        codeHash?: string;
      }): Promise<void> {
        await db.insert(magicLinks).values(values);
      },
      /** The email of an unused, unexpired link, without using it (LR-74: the confirm page). */
      async peek(tokenHash: string, now: Date): Promise<string | undefined> {
        const [row] = await db
          .select({ email: magicLinks.email })
          .from(magicLinks)
          .where(
            and(
              eq(magicLinks.tokenHash, tokenHash),
              isNull(magicLinks.usedAt),
              gt(magicLinks.expiresAt, now),
            ),
          );
        return row?.email;
      },
      /**
       * Marks an unused, unexpired link used and returns its email, in one statement, so two
       * concurrent verifies of one token cannot both succeed (TC-AU-005).
       */
      async consume(tokenHash: string, now: Date): Promise<string | undefined> {
        const [row] = await db
          .update(magicLinks)
          .set({ usedAt: now })
          .where(
            and(
              eq(magicLinks.tokenHash, tokenHash),
              isNull(magicLinks.usedAt),
              gt(magicLinks.expiresAt, now),
            ),
          )
          .returning({ email: magicLinks.email });
        return row?.email;
      },
      /**
       * OQ-115: the same for the code in the email: the address's unused, unexpired link with
       * that code is marked used, in one statement, so a code works once and its link with it.
       */
      async consumeByCode(email: string, codeHash: string, now: Date): Promise<boolean> {
        const rows = await db
          .update(magicLinks)
          .set({ usedAt: now })
          .where(
            and(
              eq(magicLinks.email, email),
              eq(magicLinks.codeHash, codeHash),
              isNull(magicLinks.usedAt),
              gt(magicLinks.expiresAt, now),
            ),
          )
          .returning({ email: magicLinks.email });
        return rows.length > 0;
      },
    },

    sessions: {
      async create(values: {
        id: string;
        userId: string;
        now: Date;
        expiresAt: Date;
        userAgent: string | null;
        ip: string | null;
      }): Promise<void> {
        await db.insert(sessions).values({
          id: values.id,
          userId: values.userId,
          createdAt: values.now,
          lastSeenAt: values.now,
          expiresAt: values.expiresAt,
          userAgent: values.userAgent,
          ip: values.ip,
        });
        // FR-21.15: signing in is being seen.
        await db.update(users).set({ lastSeenAt: values.now }).where(eq(users.id, values.userId));
      },
      /** The session and its user, if the session exists and has not expired. */
      async findValid(
        id: string,
        now: Date,
      ): Promise<{ session: Session; user: User } | undefined> {
        const [row] = await db
          .select({ session: sessions, user: users })
          .from(sessions)
          .innerJoin(users, eq(users.id, sessions.userId))
          .where(and(eq(sessions.id, id), gt(sessions.expiresAt, now)));
        return row;
      },
      async extend(id: string, lastSeenAt: Date, expiresAt: Date): Promise<void> {
        const [session] = await db
          .update(sessions)
          .set({ lastSeenAt, expiresAt })
          .where(eq(sessions.id, id))
          .returning({ userId: sessions.userId });
        // FR-21.15: so is using a session, noted as often as the session is (once a day at most).
        if (session !== undefined)
          await db.update(users).set({ lastSeenAt }).where(eq(users.id, session.userId));
      },
      /** Returns the owner of the deleted session, if there was one. */
      async remove(id: string): Promise<string | undefined> {
        const [row] = await db
          .delete(sessions)
          .where(eq(sessions.id, id))
          .returning({ userId: sessions.userId });
        return row?.userId;
      },
    },

    /** MCP access tokens by hash (FR-14, SEC-21): the caller holds the token itself. */
    accessTokens: {
      /** The token and its user, if it exists and has not expired. */
      async findValid(
        tokenHash: string,
        now: Date,
      ): Promise<{ token: AccessToken; user: User } | undefined> {
        const [row] = await db
          .select({ token: accessTokens, user: users })
          .from(accessTokens)
          .innerJoin(users, eq(users.id, accessTokens.userId))
          .where(and(eq(accessTokens.tokenHash, tokenHash), gt(accessTokens.expiresAt, now)));
        return row;
      },
      async touch(id: string, now: Date): Promise<void> {
        await db.update(accessTokens).set({ lastUsedAt: now }).where(eq(accessTokens.id, id));
      },
    },

    /**
     * OAuth for agents (FR-14.6, SEC-25). Keyed by what the caller holds (a client id, a code, a
     * token) and used only by the OAuth endpoints; the user's own list is in createRepositories.
     */
    oauth: {
      async createClient(values: {
        id: string;
        name: string;
        redirectUris: string[];
        ip: string | null;
      }): Promise<void> {
        await db.insert(oauthClients).values({
          id: values.id,
          name: values.name,
          redirectUris: values.redirectUris,
          createdIp: values.ip,
        });
      },
      async getClient(id: string): Promise<OAuthClient | undefined> {
        const [row] = await db.select().from(oauthClients).where(eq(oauthClients.id, id));
        return row;
      },
      /** The user's consent and its one-time code, together. */
      async createGrant(values: {
        userId: string;
        clientId: string;
        scope: 'read' | 'build';
        resource: string;
        expiresAt: Date;
        code: { hash: string; redirectUri: string; challenge: string; expiresAt: Date };
      }): Promise<string> {
        return db.transaction(async (tx) => {
          const [grant] = await tx
            .insert(oauthGrants)
            .values({
              userId: values.userId,
              clientId: values.clientId,
              scope: values.scope,
              resource: values.resource,
              expiresAt: values.expiresAt,
            })
            .returning({ id: oauthGrants.id });
          if (grant === undefined) throw new Error('insert returned nothing');
          await tx.insert(oauthCodes).values({
            codeHash: values.code.hash,
            grantId: grant.id,
            redirectUri: values.code.redirectUri,
            codeChallenge: values.code.challenge,
            expiresAt: values.code.expiresAt,
          });
          return grant.id;
        });
      },
      /**
       * Marks a code used, once. `reused` names the grant of a code that was already used (the
       * caller ends that grant: RFC 9700 §4.2.4); undefined when there is no such code.
       */
      async useCode(
        codeHash: string,
        now: Date,
      ): Promise<
        | { ok: true; code: typeof oauthCodes.$inferSelect; grant: OAuthGrant }
        | { ok: false; reusedGrantId?: string }
      > {
        const [used] = await db
          .update(oauthCodes)
          .set({ usedAt: now })
          .where(and(eq(oauthCodes.codeHash, codeHash), isNull(oauthCodes.usedAt)))
          .returning();
        if (used === undefined) {
          const [old] = await db
            .select({ grantId: oauthCodes.grantId })
            .from(oauthCodes)
            .where(eq(oauthCodes.codeHash, codeHash));
          return old === undefined ? { ok: false } : { ok: false, reusedGrantId: old.grantId };
        }
        const [grant] = await db.select().from(oauthGrants).where(eq(oauthGrants.id, used.grantId));
        if (grant === undefined) return { ok: false };
        return { ok: true, code: used, grant };
      },
      async addTokens(
        grantId: string,
        tokens: { hash: string; kind: 'access' | 'refresh'; expiresAt: Date }[],
      ): Promise<void> {
        await db.insert(oauthTokens).values(
          tokens.map((t) => ({
            tokenHash: t.hash,
            grantId,
            kind: t.kind,
            expiresAt: t.expiresAt,
          })),
        );
      },
      /** Rotation: a refresh token works once. Reuse names its grant, which the caller ends. */
      async useRefresh(
        tokenHash: string,
        now: Date,
      ): Promise<{ ok: true; grant: OAuthGrant } | { ok: false; reusedGrantId?: string }> {
        const [used] = await db
          .update(oauthTokens)
          .set({ usedAt: now })
          .where(
            and(
              eq(oauthTokens.tokenHash, tokenHash),
              eq(oauthTokens.kind, 'refresh'),
              isNull(oauthTokens.usedAt),
              gt(oauthTokens.expiresAt, now),
            ),
          )
          .returning({ grantId: oauthTokens.grantId });
        if (used === undefined) {
          const [old] = await db
            .select({ grantId: oauthTokens.grantId, usedAt: oauthTokens.usedAt })
            .from(oauthTokens)
            .where(and(eq(oauthTokens.tokenHash, tokenHash), eq(oauthTokens.kind, 'refresh')));
          return old?.usedAt === null || old === undefined
            ? { ok: false }
            : { ok: false, reusedGrantId: old.grantId };
        }
        const [grant] = await db
          .select()
          .from(oauthGrants)
          .where(and(eq(oauthGrants.id, used.grantId), gt(oauthGrants.expiresAt, now)));
        return grant === undefined ? { ok: false } : { ok: true, grant };
      },
      /** An unexpired access token of an unexpired grant, with its user and client. */
      async findAccess(
        tokenHash: string,
        now: Date,
      ): Promise<{ grant: OAuthGrant; user: User; clientName: string } | undefined> {
        const [row] = await db
          .select({ grant: oauthGrants, user: users, clientName: oauthClients.name })
          .from(oauthTokens)
          .innerJoin(oauthGrants, eq(oauthGrants.id, oauthTokens.grantId))
          .innerJoin(users, eq(users.id, oauthGrants.userId))
          .innerJoin(oauthClients, eq(oauthClients.id, oauthGrants.clientId))
          .where(
            and(
              eq(oauthTokens.tokenHash, tokenHash),
              eq(oauthTokens.kind, 'access'),
              gt(oauthTokens.expiresAt, now),
              gt(oauthGrants.expiresAt, now),
            ),
          );
        return row;
      },
      /** The grant a token (of either kind) belongs to, for revocation. */
      async grantOfToken(tokenHash: string): Promise<string | undefined> {
        const [row] = await db
          .select({ grantId: oauthTokens.grantId })
          .from(oauthTokens)
          .where(eq(oauthTokens.tokenHash, tokenHash));
        return row?.grantId;
      },
      async endGrant(grantId: string): Promise<void> {
        await db.delete(oauthGrants).where(eq(oauthGrants.id, grantId));
      },
      async touchGrant(grantId: string, now: Date): Promise<void> {
        await db.update(oauthGrants).set({ lastUsedAt: now }).where(eq(oauthGrants.id, grantId));
      },
    },

    audit: {
      async record(entry: {
        userId: string | null;
        action: AuditAction;
        targetType?: string;
        targetId?: string;
        meta?: Record<string, unknown>;
        ip?: string | null;
      }): Promise<void> {
        await db.insert(auditLog).values({
          userId: entry.userId,
          action: entry.action,
          targetType: entry.targetType ?? null,
          targetId: entry.targetId ?? null,
          meta: entry.meta ?? null,
          ip: entry.ip ?? null,
        });
      },
    },
  };
}

export type AuthRepository = ReturnType<typeof authRepository>;

/** LR-69: log rows deleted per statement when an account is deleted. */
export const ACCOUNT_LOG_BATCH = 5000;

/**
 * FR-01.5 / OQ-03: hard delete in one transaction. The user row cascades to everything with a
 * foreign key; proxy_logs, usage_monthly and the user's audit rows have none and are deleted
 * explicitly, as are their magic links and their invite. Finally one `account.delete` audit row
 * with only the user id. Returns undefined when the user did not exist.
 */
export async function deleteAccount(
  db: Db,
  userId: string,
): Promise<{ email: string; instanceIds: string[]; accessTokenIds: string[] } | undefined> {
  // LR-69: a busy account has millions of log rows. They go in batches first, outside the
  // transaction below, so no single statement deletes them all while the user's row is held;
  // the transaction removes the few written meanwhile.
  for (;;) {
    const result = await db.execute(
      sql`delete from proxy_logs where id in (select id from proxy_logs where user_id = ${userId} limit ${ACCOUNT_LOG_BATCH})`,
    );
    if ((result.rowCount ?? 0) < ACCOUNT_LOG_BATCH) break;
  }
  return db.transaction(async (tx) => {
    // Instance ids key Redis storage limits (rl:storage:{instanceId}) and access token ids the MCP
    // call limits (mcp:token:{tokenId}, FR-14); collected before the cascade.
    const owned = await tx
      .select({ id: instances.id })
      .from(instances)
      .innerJoin(canvases, eq(canvases.id, instances.canvasId))
      .where(eq(canvases.userId, userId));
    // OAuth grants key the same call limits (mcp:token:{grantId}, FR-14.6).
    const tokens = [
      ...(await tx
        .select({ id: accessTokens.id })
        .from(accessTokens)
        .where(eq(accessTokens.userId, userId))),
      ...(await tx
        .select({ id: oauthGrants.id })
        .from(oauthGrants)
        .where(eq(oauthGrants.userId, userId))),
    ];
    const [user] = await tx
      .delete(users)
      .where(eq(users.id, userId))
      .returning({ email: users.email });
    if (user === undefined) return undefined;
    await tx.delete(proxyLogs).where(eq(proxyLogs.userId, userId));
    await tx.delete(usageMonthly).where(eq(usageMonthly.userId, userId));
    await tx.delete(auditLog).where(eq(auditLog.userId, userId));
    await tx.delete(magicLinks).where(eq(magicLinks.email, user.email));
    await tx.delete(invites).where(eq(invites.email, user.email));
    await tx.delete(planGrants).where(eq(planGrants.email, user.email));
    // The invite and plan CLIs' audit rows name the email as their target (TC-AU-028).
    await tx
      .delete(auditLog)
      .where(
        and(inArray(auditLog.targetType, ['invite', 'plan']), eq(auditLog.targetId, user.email)),
      );
    // LR-69: only the id, as said above: the address would tie the deleted user to a network
    // for a year.
    await tx.insert(auditLog).values({ userId, action: 'account.delete', ip: null, meta: null });
    return {
      email: user.email,
      instanceIds: owned.map((r) => r.id),
      accessTokenIds: tokens.map((r) => r.id),
    };
  });
}

/** The rolled-up proxy call count for a month (`month` = first day, YYYY-MM-01). */
export async function usageForMonth(db: Db, userId: string, month: string): Promise<number> {
  const [row] = await db
    .select({ calls: usageMonthly.proxyCalls })
    .from(usageMonthly)
    .where(and(eq(usageMonthly.userId, userId), eq(usageMonthly.month, month)));
  return row?.calls ?? 0;
}

/** The rolled-up calls and cache hits for a month (`month` = first day), for when Redis is down. */
export async function usageTotalsForMonth(
  db: Db,
  userId: string,
  month: string,
): Promise<{ proxyCalls: number; cacheHits: number }> {
  const [row] = await db
    .select({ proxyCalls: usageMonthly.proxyCalls, cacheHits: usageMonthly.cacheHits })
    .from(usageMonthly)
    .where(and(eq(usageMonthly.userId, userId), eq(usageMonthly.month, month)));
  return row ?? { proxyCalls: 0, cacheHits: 0 };
}

/** Readiness probe (TDD §17). */
export async function pingDb(db: Db): Promise<void> {
  await db.execute(sql`select 1`);
}
