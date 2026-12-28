// Sharing a canvas with people, the owner's side (FR-20, OQ-107): saved groups, who a canvas is
// shared with and whose keys its panes use, and a read-only link's key choice. Groups and people
// shares are Max's and Ultra's; links stay Pro's (FR-17). On a lower plan the owner can still see
// and remove what they made, but not add to it, and viewers find it paused (FR-20.10).
import {
  type Db,
  type User,
  createShareGroup,
  deletePeopleShare,
  deleteShareGroup,
  groupCanvases,
  listShareGroups,
  peopleShareForCanvas,
  putPeopleShare,
  setShareKeys,
  shareAudience,
  shareForCanvas,
  sharesUsingGroup,
  updateShareGroup,
  type GroupWithMembers,
  type PeopleShareState,
  type Repositories,
} from '@dotpane/db';
import {
  type CreateShareGroupRequestSchema,
  type LinkKeysSchema,
  type PeopleShareStateSchema,
  type Plan,
  type PutPeopleShareRequestSchema,
  SHARING,
  type ShareGroupSchema,
  type ShareGroupCanvasesResponseSchema,
  type ShareGroupsResponseSchema,
  type ShareKeys,
  type UpdateShareGroupRequestSchema,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import { sha256Hex } from '@dotpane/crypto';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type * as z from 'zod';

import { normalizeEmail } from '../auth/sign-in.ts';
import { BillingService } from '../billing/billing.service.ts';
import type { Config } from '../config/env.ts';
import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import { canvasSharedEmail, type Mailer } from '../mail/mailer.ts';
import type { RateLimiter } from '../ratelimit/rate-limiter.ts';
import { CONFIG, DB, LOGGER, MAILER, RATE_LIMITER, REDIS, REPOS } from '../tokens.ts';

/** What a plan allows (FR-20.2): none below Max. */
export function sharingLimits(plan: Plan): { groups: number; people: number } {
  if (plan === 'ultra') return { groups: SHARING.groups.ultra, people: SHARING.people.ultra };
  if (plan === 'max') return { groups: SHARING.groups.max, people: SHARING.people.max };
  return { groups: 0, people: 0 };
}

/** Invitation emails go one after another, this far apart, so the mail API isn't flooded. */
const MAIL_GAP_MS = 600;
const DAY_MS = 24 * 60 * 60 * 1000;

const groupDto = ({ group, members }: GroupWithMembers): z.infer<typeof ShareGroupSchema> => ({
  id: group.id,
  name: group.name,
  members,
});

@Injectable()
export class PeopleSharingService {
  readonly #db: Db;
  readonly #repos: Repositories;
  readonly #config: Config;
  readonly #logger: Logger;
  readonly #mailer: Mailer;
  readonly #limiter: RateLimiter;
  readonly #billing: BillingService;
  readonly #redis: Redis;
  /** Invitation emails waiting to go, sent by one loop at a time. */
  #outbox: Promise<void> = Promise.resolve();

  constructor(
    @Inject(DB) db: Db,
    @Inject(REPOS) repos: Repositories,
    @Inject(CONFIG) config: Config,
    @Inject(LOGGER) logger: Logger,
    @Inject(MAILER) mailer: Mailer,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
    @Inject(BillingService) billing: BillingService,
    @Inject(REDIS) redis: Redis,
  ) {
    this.#redis = redis;
    this.#db = db;
    this.#repos = repos;
    this.#config = config;
    this.#logger = logger;
    this.#mailer = mailer;
    this.#limiter = limiter;
    this.#billing = billing;
  }

  /** Resolves once every invitation email queued so far was sent or given up on (tests). */
  idle(): Promise<void> {
    return this.#outbox;
  }

  async #limits(user: User) {
    return sharingLimits(await this.#billing.plan(user));
  }

  /** Max and up, or 403 with what to do. */
  async #requireMax(user: User) {
    const limits = await this.#limits(user);
    if (limits.groups === 0)
      throw new AppError(403, 'FORBIDDEN', 'Sharing with people is on Max and Ultra.');
    return limits;
  }

  /** Lowercased, trimmed and checked against the plan and the owner's own address. */
  #addresses(user: User, emails: readonly string[], max: number): string[] {
    const list = [...new Set(emails.map(normalizeEmail))];
    if (list.includes(user.email))
      throw new AppError(400, 'VALIDATION_FAILED', 'That’s your own address.');
    if (list.length > max)
      throw new AppError(
        409,
        'LIMIT_REACHED',
        `Up to ${String(max)} people on your plan.${max < SHARING.people.ultra ? ` Ultra allows ${String(SHARING.people.ultra)}.` : ''}`,
      );
    return list;
  }

  // --- groups ---------------------------------------------------------------------------------

  async groups(user: User): Promise<z.infer<typeof ShareGroupsResponseSchema>> {
    const [limits, groups] = await Promise.all([
      this.#limits(user),
      listShareGroups(this.#db, user.id),
    ]);
    return {
      available: limits.groups > 0,
      maxGroups: limits.groups,
      maxPeople: limits.people,
      groups: groups.map(groupDto),
    };
  }

  /** OQ-116: which canvases each group sees. */
  async groupCanvases(user: User): Promise<z.infer<typeof ShareGroupCanvasesResponseSchema>> {
    const byGroup = new Map<string, { id: string; name: string }[]>();
    for (const row of await groupCanvases(this.#db, user.id))
      byGroup.set(row.groupId, [
        ...(byGroup.get(row.groupId) ?? []),
        { id: row.canvasId, name: row.canvasName },
      ]);
    return { groups: [...byGroup].map(([groupId, canvases]) => ({ groupId, canvases })) };
  }

  async #group(user: User, id: string) {
    const group = (await listShareGroups(this.#db, user.id)).find((g) => g.group.id === id);
    if (group === undefined) throw notFound();
    return groupDto(group);
  }

  async createGroup(
    user: User,
    body: z.infer<typeof CreateShareGroupRequestSchema>,
  ): Promise<z.infer<typeof ShareGroupSchema>> {
    const limits = await this.#requireMax(user);
    const emails = this.#addresses(user, body.emails, limits.people);
    const result = await createShareGroup(this.#db, user.id, body.name, emails, limits.groups);
    if (!result.ok) throw groupProblem(result.reason, limits.groups);
    return this.#group(user, result.group.id);
  }

  /** Changing members reaches every canvas shared with the group; new members get an email. */
  async updateGroup(
    user: User,
    id: string,
    body: z.infer<typeof UpdateShareGroupRequestSchema>,
  ): Promise<z.infer<typeof ShareGroupSchema>> {
    const limits = await this.#requireMax(user);
    const emails =
      body.emails === undefined ? undefined : this.#addresses(user, body.emails, limits.people);
    const shares = emails === undefined ? [] : await sharesUsingGroup(this.#db, user.id, id);
    const before = await Promise.all(shares.map((s) => shareAudience(this.#db, s.share.id)));
    const result = await updateShareGroup(this.#db, user.id, id, { name: body.name, emails });
    if (!result.ok) throw groupProblem(result.reason, limits.groups);
    for (const [i, { share, canvasName }] of shares.entries()) {
      const had = new Set(before[i]);
      const now = await shareAudience(this.#db, share.id);
      this.#invite(
        user,
        share.id,
        canvasName,
        now.filter((e) => !had.has(e)),
      );
    }
    return this.#group(user, result.group.id);
  }

  /** Allowed on any plan: removing is never blocked. */
  async deleteGroup(user: User, id: string): Promise<void> {
    if (!(await deleteShareGroup(this.#db, user.id, id))) throw notFound();
  }

  // --- a canvas's people ----------------------------------------------------------------------

  async #dto(user: User, state: PeopleShareState | undefined) {
    const limits = await this.#limits(user);
    return {
      share:
        state === undefined
          ? null
          : {
              keys: state.share.keys,
              blur: state.share.blur,
              groupIds: state.groupIds,
              emails: state.emails,
              people: (await shareAudience(this.#db, state.share.id)).length,
              createdAt: state.share.createdAt.toISOString(),
            },
      available: limits.groups > 0,
      maxPeople: limits.people,
    };
  }

  async people(user: User, canvasId: string): Promise<z.infer<typeof PeopleShareStateSchema>> {
    if ((await this.#repos.canvases.get(user.id, canvasId)) === undefined) throw notFound();
    return this.#dto(user, await peopleShareForCanvas(this.#db, user.id, canvasId));
  }

  async putPeople(
    user: User,
    canvasId: string,
    body: z.infer<typeof PutPeopleShareRequestSchema>,
  ): Promise<z.infer<typeof PeopleShareStateSchema>> {
    const limits = await this.#requireMax(user);
    const emails = this.#addresses(user, body.emails, limits.people);
    const result = await putPeopleShare(this.#db, user.id, canvasId, {
      keys: body.keys,
      blur: body.blur,
      groupIds: body.groupIds,
      emails,
    });
    if (!result.ok) throw notFound();
    const canvas = await this.#repos.canvases.get(user.id, canvasId);
    this.#invite(user, result.state.share.id, canvas?.name ?? 'a canvas', result.added);
    return this.#dto(user, result.state);
  }

  async deletePeople(user: User, canvasId: string): Promise<void> {
    if (!(await deletePeopleShare(this.#db, user.id, canvasId))) throw notFound();
  }

  // --- a link's keys (FR-20.3) ----------------------------------------------------------------

  async linkKeys(user: User, canvasId: string): Promise<z.infer<typeof LinkKeysSchema>> {
    if ((await this.#repos.canvases.get(user.id, canvasId)) === undefined) throw notFound();
    const share = await shareForCanvas(this.#db, user.id, canvasId);
    return { keys: share?.keys ?? null };
  }

  async putLinkKeys(
    user: User,
    canvasId: string,
    keys: ShareKeys,
  ): Promise<z.infer<typeof LinkKeysSchema>> {
    if ((await this.#billing.plan(user)) === 'free')
      throw new AppError(403, 'FORBIDDEN', 'Read-only links are on Pro and up.');
    const row = await setShareKeys(this.#db, user.id, canvasId, keys);
    if (row === undefined) throw notFound();
    return { keys: row.keys };
  }

  // --- invitation emails (FR-20.7) ------------------------------------------------------------

  /**
   * LR-41: one invitation per owner and address in 30 days, and one a day to an address from
   * anyone, so sharing, removing and sharing again can't send a stranger email after email.
   * Without Redis, none is sent (the canvas is still there when they sign in).
   */
  async #firstInvitation(ownerId: string, to: string): Promise<boolean> {
    const pair = await this.#redis.set(
      `mail:invite:${sha256Hex(`${ownerId}:${to}`)}`,
      '1',
      'EX',
      INVITATION_REMEMBERED_SECONDS,
      'NX',
    );
    if (pair === null) return false;
    const today = await this.#redis.set(
      `mail:invite-to:${sha256Hex(to)}`,
      '1',
      'EX',
      DAY_MS / 1000,
      'NX',
    );
    return today !== null;
  }

  /**
   * Queues an email to each address the share now reaches, at most SHARING.emailsPerDay a day per
   * owner. Best effort: a person who got no email still finds the canvas when they sign in.
   */
  #invite(owner: User, shareId: string, canvasName: string, emails: readonly string[]) {
    if (emails.length === 0) return;
    const link = `${this.#config.appOrigin}/s/${shareId}`;
    this.#outbox = this.#outbox.then(async () => {
      for (const [i, to] of emails.entries()) {
        try {
          if (!(await this.#firstInvitation(owner.id, to))) continue;
          const all = await this.#limiter.fixedWindow(
            'rl:share-mail-all',
            SHARING.emailsPerDayInTotal,
            DAY_MS,
          );
          if (!all.allowed) {
            this.#logger.error('share invitations over the day’s total for everyone');
            return;
          }
          const allowed = await this.#limiter.fixedWindow(
            `rl:share-mail:${owner.id}`,
            SHARING.emailsPerDay,
            DAY_MS,
          );
          if (!allowed.allowed) {
            this.#logger.warn(
              { skipped: emails.length - i },
              'share invitations over the day’s limit',
            );
            return;
          }
          if (i > 0) await new Promise((resolve) => setTimeout(resolve, MAIL_GAP_MS));
          await this.#mailer.send(canvasSharedEmail(to, owner.email, canvasName, link));
        } catch (e) {
          // By name only: an error message could carry the address.
          this.#logger.warn(
            { kind: e instanceof Error ? e.name : typeof e },
            'share invitation not sent',
          );
        }
      }
    });
  }
}

/** LR-41: how long an owner's invitation to one address is remembered. */
const INVITATION_REMEMBERED_SECONDS = 30 * 24 * 60 * 60;

function groupProblem(reason: 'limit_reached' | 'name_taken' | 'not_found', maxGroups: number) {
  if (reason === 'not_found') return notFound();
  if (reason === 'name_taken')
    return new AppError(409, 'VALIDATION_FAILED', 'You already have a group with this name.');
  return new AppError(
    409,
    'LIMIT_REACHED',
    `You have ${String(maxGroups)} groups, the most on your plan.${maxGroups < SHARING.groups.ultra ? ` Ultra allows ${String(SHARING.groups.ultra)}.` : ''}`,
  );
}
