// The operator desk (FR-24, SEC-36, TDD §5.14): the public canvas's and the Marketplace's review,
// in a page instead of the commands. It decides nothing of its own: every decision calls what the
// `wall` and `market` commands call, and is written to the same audit log, with who made it.
//
// Who gets in (SEC-36), all three or a 404 that says nothing:
//   1. the session's address is on the operator list, which is the api's own setting (OPERATORS),
//      never a row a request could write;
//   2. the session itself: the usual sign-in by email link;
//   3. a one-time code from that operator's authenticator app, which opens the desk for that
//      session only, for DESK.unlockMinutes. A code works once, and only a few may be tried.
import { verifyTotp } from '@dotpane/crypto';
import {
  approveListing,
  approveWallPane,
  authRepository,
  blockSeller,
  type Db,
  dropWallDraw,
  listingVersion,
  openReports,
  operatorLog,
  pendingListings,
  rejectWallPane,
  removeListing,
  removeWallPane,
  type Repositories,
  type User,
  versionPictures,
  type WallPane,
  wallPaneById,
  wallPaneOwnerEmail,
  wallReportsList,
  wallReviewQueue,
} from '@dotpane/db';
import {
  DESK,
  type DeskDecision,
  type DeskLog,
  type DeskMarketQueue,
  type DeskMarketVersion,
  type DeskReports,
  type DeskState,
  type DeskWallPane,
  type DeskWallQueue,
  wallDay,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';

import type { Clock } from '../clock.ts';
import type { Config } from '../config/env.ts';
import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import type { AuthContext } from '../http/request-context.ts';
import {
  deskOpenedEmail,
  type Mailer,
  type WallDecision,
  wallDecisionEmail,
} from '../mail/mailer.ts';
import { enforce, type RateLimiter } from '../ratelimit/rate-limiter.ts';
import { CLOCK, CONFIG, DB, MAILER, RATE_LIMITER, REDIS, REPOS } from '../tokens.ts';

interface Operator {
  user: User;
  sessionId: string;
}

const unlockKey = (sessionId: string) => `desk:unlock:${sessionId}`;
/** `ada@example.com` → `a•••@example.com`: enough to tell accounts apart, not to write to one. */
const masked = (email: string) => {
  const at = email.lastIndexOf('@');
  return `${email.charAt(0)}•••@${at === -1 ? '' : email.slice(at + 1)}`;
};
const publicNow = (row: WallPane): 'no' | 'yes' | 'taken_down' =>
  row.live === null ? 'no' : row.removedAt === null ? 'yes' : 'taken_down';
const hostsOf = (manifest: unknown): string[] => {
  const network = (manifest as { network?: unknown } | null)?.network;
  return Array.isArray(network) ? network.map(String) : [];
};

@Injectable()
export class DeskService {
  readonly #config: Config;
  readonly #db: Db;
  readonly #repos: Repositories;
  readonly #redis: Redis;
  readonly #clock: Clock;
  readonly #limiter: RateLimiter;
  readonly #mailer: Mailer;

  constructor(
    @Inject(CONFIG) config: Config,
    @Inject(DB) db: Db,
    @Inject(REPOS) repos: Repositories,
    @Inject(REDIS) redis: Redis,
    @Inject(CLOCK) clock: Clock,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
    @Inject(MAILER) mailer: Mailer,
  ) {
    this.#config = config;
    this.#db = db;
    this.#repos = repos;
    this.#redis = redis;
    this.#clock = clock;
    this.#limiter = limiter;
    this.#mailer = mailer;
  }

  // --- getting in (SEC-36) -----------------------------------------------------------------------

  /** The operator's secret, or a 404 like any page that isn't there: no list, or not on it. */
  #secret(auth: AuthContext | undefined): Buffer {
    const secret =
      auth === undefined
        ? undefined
        : this.#config.operators.get(auth.user.email.trim().toLowerCase());
    if (secret === undefined) throw notFound();
    return secret;
  }

  /** An operator whose desk is open in this session; anyone else gets the same 404. */
  async #open(auth: AuthContext | undefined): Promise<Operator> {
    this.#secret(auth);
    if (auth === undefined || (await this.#redis.get(unlockKey(auth.sessionId))) === null)
      throw notFound();
    return { user: auth.user, sessionId: auth.sessionId };
  }

  #audit(
    operator: User,
    action: Parameters<ReturnType<typeof authRepository>['audit']['record']>[0]['action'],
    target: { type: string; id: string } | null,
    meta: Record<string, unknown> = {},
    ip: string | null = null,
  ): Promise<void> {
    return authRepository(this.#db).audit.record({
      userId: operator.id,
      action,
      ...(target === null ? {} : { targetType: target.type, targetId: target.id }),
      meta: { by: 'desk', ...meta },
      ip,
    });
  }

  async state(auth: AuthContext | undefined): Promise<DeskState> {
    this.#secret(auth);
    const until = auth === undefined ? null : await this.#redis.get(unlockKey(auth.sessionId));
    return { unlocked: until !== null, until };
  }

  async unlock(auth: AuthContext | undefined, code: string, ip: string | null): Promise<DeskState> {
    const secret = this.#secret(auth);
    if (auth === undefined) throw notFound();
    // Counted before the code is looked at, right or wrong: a guesser gets five tries, not five
    // wrong ones and as many right ones as it likes.
    await enforce(() =>
      this.#limiter.slidingWindow(
        `rl:desk:${auth.user.id}`,
        DESK.codeTries,
        DESK.lockMinutes * 60_000,
      ),
    );
    const now = this.#clock.now();
    const step = verifyTotp(secret, code, now.getTime());
    // A code opens the desk once: its step is remembered for as long as it could match again.
    const fresh =
      step !== undefined &&
      (await this.#redis.set(`desk:step:${auth.user.id}:${String(step)}`, '1', 'EX', 120, 'NX')) ===
        'OK';
    if (!fresh) {
      await this.#audit(auth.user, 'desk.refused', null, {}, ip);
      throw new AppError(
        403,
        'FORBIDDEN',
        'That code is not right, or it was used already. Wait for the next one.',
      );
    }
    const until = new Date(now.getTime() + DESK.unlockMinutes * 60_000).toISOString();
    await this.#redis.set(unlockKey(auth.sessionId), until, 'EX', DESK.unlockMinutes * 60);
    await this.#audit(auth.user, 'desk.unlock', null, {}, ip);
    // The operator is told each time their desk opens; a mail that can't be sent changes nothing.
    try {
      await this.#mailer.send(deskOpenedEmail(auth.user.email, now, this.#config.appOrigin));
    } catch {
      // Nothing to do: the unlock is in the log either way.
    }
    return { unlocked: true, until };
  }

  async lock(auth: AuthContext | undefined): Promise<DeskState> {
    this.#secret(auth);
    if (auth !== undefined) await this.#redis.del(unlockKey(auth.sessionId));
    return { unlocked: false, until: null };
  }

  // --- the public canvas (FR-21.7) ---------------------------------------------------------------

  async wallQueue(auth: AuthContext | undefined): Promise<DeskWallQueue> {
    await this.#open(auth);
    const rows = await wallReviewQueue(this.#db);
    return {
      panes: rows.slice(0, DESK.listLimit).map((r) => ({
        id: r.id,
        name: r.pending?.name ?? r.name,
        sizePlan: r.sizePlan,
        account: masked(r.email),
        sentAt: (r.pendingAt ?? r.updatedAt).toISOString(),
        publicNow: publicNow(r),
      })),
    };
  }

  async wallPane(auth: AuthContext | undefined, id: string): Promise<DeskWallPane> {
    await this.#open(auth);
    const row = await wallPaneById(this.#db, id);
    if (row === undefined || (row.pending === null && row.live === null)) throw notFound();
    const email = await wallPaneOwnerEmail(this.#db, id);
    return {
      id: row.id,
      sizePlan: row.sizePlan,
      account: masked(email ?? ''),
      sentAt: (row.pendingAt ?? row.updatedAt).toISOString(),
      publicNow: publicNow(row),
      pending: row.pending,
      live: row.live,
    };
  }

  /** Tells the owner, as the `wall` command does (FR-21.11); a decision stands when it can't. */
  async #tell(decision: WallDecision, row: WallPane, note: string | null): Promise<boolean> {
    const to = await wallPaneOwnerEmail(this.#db, row.id);
    if (to === undefined) return false;
    const name = decision === 'approved' ? (row.live?.name ?? row.name) : row.name;
    try {
      await this.#mailer.send(wallDecisionEmail(to, decision, name, note, this.#config.appOrigin));
      return true;
    } catch {
      return false;
    }
  }

  async wallApprove(auth: AuthContext | undefined, id: string): Promise<DeskDecision> {
    const operator = await this.#open(auth);
    const row = await approveWallPane(this.#db, id, this.#clock.now());
    if (row === undefined) return { done: false, emailed: false };
    await this.#audit(operator.user, 'wall.approve', { type: 'wall_pane', id });
    return { done: true, emailed: await this.#tell('approved', row, null) };
  }

  async wallReject(auth: AuthContext | undefined, id: string, note: string): Promise<DeskDecision> {
    const operator = await this.#open(auth);
    const row = await rejectWallPane(this.#db, id, note, this.#clock.now());
    if (row === undefined) return { done: false, emailed: false };
    await this.#audit(operator.user, 'wall.reject', { type: 'wall_pane', id }, { note });
    return { done: true, emailed: await this.#tell('sent_back', row, note) };
  }

  async wallRemove(auth: AuthContext | undefined, id: string, note: string): Promise<DeskDecision> {
    const operator = await this.#open(auth);
    const row = await removeWallPane(this.#db, id, note, this.#clock.now());
    if (row === undefined) return { done: false, emailed: false };
    await this.#audit(operator.user, 'wall.remove', { type: 'wall_pane', id }, { note });
    return { done: true, emailed: await this.#tell('taken_down', row, note) };
  }

  /** The panes' sizes are read from their plans again on the next visit (OQ-160). */
  async wallRedraw(auth: AuthContext | undefined): Promise<DeskDecision> {
    await this.#open(auth);
    return {
      done: await dropWallDraw(this.#db, wallDay(this.#clock.now())),
      emailed: false,
    };
  }

  // --- the Marketplace (LR-51) -------------------------------------------------------------------

  async marketQueue(auth: AuthContext | undefined): Promise<DeskMarketQueue> {
    await this.#open(auth);
    const rows = await pendingListings(this.#db, DESK.listLimit);
    return {
      // A listing in the queue has a version waiting, so the number is there; the type cannot say so.
      listings: rows.flatMap((r) =>
        r.latestVersion === null
          ? []
          : [
              {
                id: r.id,
                name: r.name,
                seller: r.handle ?? masked(r.email),
                latestVersion: r.latestVersion,
                approvedVersion: r.approvedVersion,
                sentAt: r.at.toISOString(),
                hosts: hostsOf(r.manifest),
              },
            ],
      ),
    };
  }

  async marketVersion(
    auth: AuthContext | undefined,
    id: string,
    number: number,
  ): Promise<DeskMarketVersion> {
    await this.#open(auth);
    const row = await listingVersion(this.#db, id, number);
    if (row === undefined) throw notFound();
    const approved =
      row.listing.approvedVersion === null || row.listing.approvedVersion === number
        ? undefined
        : await listingVersion(this.#db, id, row.listing.approvedVersion);
    const [pictures, seller] = await Promise.all([
      versionPictures(this.#db, id, number),
      this.#repos.users.get(row.listing.sellerId),
    ]);
    const files = (v: typeof row.version) => ({
      number: v.number,
      manifest: v.manifest,
      html: v.html,
      css: v.css,
      js: v.js,
    });
    return {
      id: row.listing.id,
      name: row.listing.name,
      seller: masked(seller?.email ?? ''),
      status: row.listing.status,
      latestVersion: row.listing.latestVersion ?? row.version.number,
      version: files(row.version),
      approved: approved === undefined ? null : files(approved.version),
      pictures: pictures.map((p) => ({
        kind: p.kind,
        mime: p.mime,
        width: p.width,
        height: p.height,
        data: p.bytes.toString('base64'),
      })),
    };
  }

  async marketApprove(
    auth: AuthContext | undefined,
    id: string,
    version: number,
  ): Promise<DeskDecision> {
    const operator = await this.#open(auth);
    const done = await approveListing(this.#db, id, version);
    if (done)
      await this.#audit(operator.user, 'listing.approve', { type: 'listing', id }, { version });
    return { done, emailed: false };
  }

  async marketRemove(auth: AuthContext | undefined, id: string): Promise<DeskDecision> {
    const operator = await this.#open(auth);
    const done = await removeListing(this.#db, id);
    if (done) await this.#audit(operator.user, 'listing.remove', { type: 'listing', id });
    return { done, emailed: false };
  }

  /** Stops the listing's seller selling: every listing of theirs is removed, its copies held. */
  async marketBlock(auth: AuthContext | undefined, id: string): Promise<DeskDecision> {
    const operator = await this.#open(auth);
    const row = await listingVersion(this.#db, id, 1);
    const seller =
      row === undefined ? undefined : await this.#repos.users.get(row.listing.sellerId);
    const blocked = seller === undefined ? undefined : await blockSeller(this.#db, seller.email);
    if (blocked === undefined) return { done: false, emailed: false };
    await this.#audit(
      operator.user,
      'seller.block',
      { type: 'user', id: blocked.userId },
      { listingsRemoved: blocked.removed },
    );
    return { done: true, emailed: false };
  }

  // --- reports and the log -----------------------------------------------------------------------

  async reports(auth: AuthContext | undefined): Promise<DeskReports> {
    await this.#open(auth);
    const [wall, market] = await Promise.all([
      wallReportsList(this.#db, DESK.listLimit),
      openReports(this.#db, DESK.listLimit),
    ]);
    return {
      wall: wall.map((r) => ({
        at: r.createdAt.toISOString(),
        paneId: r.wallPaneId,
        name: r.name,
        reason: r.reason,
      })),
      market: market.map((r) => ({
        at: r.at.toISOString(),
        listingId: r.listingId,
        name: r.name,
        status: r.status,
        reason: r.reason,
      })),
    };
  }

  async log(auth: AuthContext | undefined): Promise<DeskLog> {
    await this.#open(auth);
    const rows = await operatorLog(this.#db, DESK.listLimit);
    const text = (value: unknown) => (typeof value === 'string' ? value : null);
    return {
      entries: rows
        // A seller may remove their own listing; only the operator's removals belong here.
        .filter((r) => r.action !== 'listing.remove' || text(r.meta?.['by']) !== null)
        .map((r) => ({
          at: r.at.toISOString(),
          action: r.action,
          by: text(r.meta?.['by']) ?? '',
          target: r.targetId,
          note: text(r.meta?.['note']),
        })),
    };
  }
}
