// The public canvas (FR-21, OQ-145, SEC-35). An account has one pane on it: one of its own panes,
// with no network and no keys, sent for review as a frozen copy. Anyone, signed in or not, sees
// only what the operator approved: every public pane in the day's order (OQ-160), its first rows
// as today's wall, and each pane's approved code for its frame. Nothing here runs a pane or calls
// out.
import {
  countWallHit,
  type Db,
  deleteWallPane,
  keepWallDraw,
  listPublicWallPanes,
  publicWallCounts,
  publicWallPane,
  reportWallPane,
  type Repositories,
  saveWallDraft,
  sendWallPane,
  type User,
  wallCandidates,
  wallDrawOf,
  type WallPane,
  wallPaneOf,
  wallSourcePaneName,
  wallStatsSince,
  withdrawWallPane,
} from '@dotpane/db';
import {
  isMarketplaceCopy,
  nextWallDraw,
  type Plan,
  PLANS,
  packWall,
  type PutWallPaneRequest,
  WALL,
  WALL_CATEGORIES,
  WALL_SIZES,
  type WallCard,
  type WallCategory,
  type WallHitKind,
  type WallCode,
  type WallCounts,
  wallDay,
  type WallList,
  type WallListQuerySchema,
  type WallMine,
  type WallState,
  type WallToday,
  wallActiveSince,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type * as z from 'zod';

import { BillingService } from '../billing/billing.service.ts';
import type { Clock } from '../clock.ts';
import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import { storedManifest } from '../panes/manifest.ts';
import { enforce, type RateLimiter } from '../ratelimit/rate-limiter.ts';
import { CLOCK, DB, RATE_LIMITER, REPOS } from '../tokens.ts';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const refused = (message: string) => new AppError(409, 'VALIDATION_FAILED', message);
const asPlan = (value: string): Plan =>
  (PLANS as readonly string[]).includes(value) ? (value as Plan) : 'free';

/** Where an entry stands, for its owner. */
export function wallStateOf(row: WallPane): WallState {
  if (row.pending !== null) return 'pending';
  if (row.removedAt !== null) return 'removed';
  if (row.rejectedAt !== null) return 'rejected';
  if (row.live !== null) return 'public';
  return 'draft';
}

/**
 * A public pane as anyone sees it: what was approved, at its owner's plan's size (read on the
 * day's first visit). `onWall`: in today's first rows, the first page of the order (OQ-160).
 */
function cardOf(row: WallPane, onWall: boolean): WallCard {
  const live = row.live;
  if (live === null) throw new Error('a card needs an approved version');
  const size = WALL_SIZES[asPlan(row.sizePlan)];
  return {
    id: row.id,
    name: live.name,
    by: live.by,
    tagline: live.tagline,
    link: live.link,
    categories: live.categories.filter((c): c is WallCategory =>
      (WALL_CATEGORIES as readonly string[]).includes(c),
    ),
    w: size.w,
    h: size.h,
    onWall,
  };
}

@Injectable()
export class WallService {
  readonly #db: Db;
  readonly #repos: Repositories;
  readonly #clock: Clock;
  readonly #limiter: RateLimiter;
  readonly #billing: BillingService;
  constructor(
    @Inject(DB) db: Db,
    @Inject(REPOS) repos: Repositories,
    @Inject(CLOCK) clock: Clock,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
    @Inject(BillingService) billing: BillingService,
  ) {
    this.#db = db;
    this.#repos = repos;
    this.#clock = clock;
    this.#limiter = limiter;
    this.#billing = billing;
  }

  // --- the owner's own (signed in) ---------------------------------------------------------------

  async mine(user: User): Promise<WallMine> {
    const plan = await this.#billing.plan(user);
    const row = await wallPaneOf(this.#db, user.id);
    // FR-21.14: every public pane is on the wall (OQ-160), counted as the public route counts them.
    const first = await this.#firstRows();
    const drawnToday = (await publicWallCounts(this.#db, this.#activeSince())).total;
    if (row === undefined) return { plan, size: WALL_SIZES[plan], drawnToday, entry: null };
    const paneName =
      row.sourcePaneId === null
        ? undefined
        : await wallSourcePaneName(this.#db, user.id, row.sourcePaneId);
    const isPublic = row.live !== null && row.removedAt === null;
    return {
      plan,
      size: WALL_SIZES[plan],
      drawnToday,
      entry: {
        id: row.id,
        paneId: paneName === undefined ? null : row.sourcePaneId,
        paneName: paneName ?? null,
        details: {
          name: row.name,
          by: row.by,
          tagline: row.tagline,
          link: row.link,
          categories: row.categories.filter((c): c is WallCategory =>
            (WALL_CATEGORIES as readonly string[]).includes(c),
          ),
        },
        state: wallStateOf(row),
        isPublic,
        onWallToday: isPublic && first.some((r) => r.id === row.id),
        note: row.note,
        sentAt: row.pendingAt?.toISOString() ?? null,
        publicSince: row.liveAt?.toISOString() ?? null,
        stats: await this.#stats(row.id),
      },
    };
  }

  /** Saves what the owner is editing. Nothing becomes public by this. */
  async save(user: User, body: PutWallPaneRequest): Promise<WallMine> {
    const { paneId, ...details } = body;
    if ((await this.#repos.panes.get(user.id, paneId)) === undefined) throw notFound();
    await saveWallDraft(this.#db, user.id, { sourcePaneId: paneId, ...details }, this.#clock.now());
    return await this.mine(user);
  }

  /**
   * FR-21.3, SEC-35: freezes the pane's latest saved version with what the owner wrote beside it,
   * and puts it in the operator's queue. Only the owner's own code, and only code that cannot
   * call out: no hosts and no keys in its manifest.
   */
  async send(user: User): Promise<WallMine> {
    const row = await wallPaneOf(this.#db, user.id);
    if (row === undefined) throw refused('Save your pane’s details first.');
    const pane =
      row.sourcePaneId === null
        ? undefined
        : await this.#repos.panes.get(user.id, row.sourcePaneId);
    if (pane === undefined) throw refused('The pane this was made from is gone. Choose another.');
    if (pane.gallerySlug !== null || isMarketplaceCopy(pane))
      throw refused('Only a pane you wrote yourself can go on the public canvas.');
    if (pane.latestVersionNumber === null) throw refused('Save a version of the pane first.');
    const version = await this.#repos.versions.get(user.id, pane.id, pane.latestVersionNumber);
    if (version === undefined) throw refused('Save a version of the pane first.');
    const manifest = storedManifest(version.manifest);
    if (manifest.network.length > 0 || Object.keys(manifest.secrets).length > 0)
      throw refused(
        'A public pane can’t call out. Remove the hosts and keys from its manifest and save a version.',
      );
    await enforce(() =>
      this.#limiter.fixedWindow(`rl:wall:send:${user.id}`, WALL.sendsPerDay, DAY_MS),
    );
    const now = this.#clock.now();
    await sendWallPane(
      this.#db,
      user.id,
      {
        name: row.name,
        by: row.by,
        tagline: row.tagline,
        link: row.link,
        categories: row.categories,
        html: version.html,
        css: version.css,
        js: version.js,
      },
      await this.#billing.plan(user),
      now,
    );
    return await this.mine(user);
  }

  /** Takes back what was sent and not reviewed yet. */
  async withdraw(user: User): Promise<WallMine> {
    await withdrawWallPane(this.#db, user.id, this.#clock.now());
    return await this.mine(user);
  }

  /** Removes the account's public pane, the approved version with it. */
  async remove(user: User): Promise<void> {
    if (!(await deleteWallPane(this.#db, user.id))) throw notFound();
  }

  // --- what anyone sees (SEC-35) -------------------------------------------------------------------

  async publicRead(ip: string | null): Promise<void> {
    await enforce(() =>
      this.#limiter.slidingWindow(`rl:wall:${ip ?? 'unknown'}`, WALL.publicReadsPerMinute, 60_000),
    );
  }

  async codeRead(ip: string | null): Promise<void> {
    await enforce(() =>
      this.#limiter.slidingWindow(
        `rl:wall:code:${ip ?? 'unknown'}`,
        WALL.codeReadsPerMinute,
        60_000,
      ),
    );
  }

  /**
   * FR-21.5, OQ-160: today's first rows, the first page of the day's order. `placements` are those
   * of them that fit the old 12 × 6 wall, for the site's window and the picture; the wall itself
   * reads the whole order from the list, a page at a time.
   */
  async today(): Promise<WallToday> {
    const day = wallDay(this.#clock.now());
    const panes = (await this.#firstRows()).map((r) => cardOf(r, true));
    const { placements, rows } = packWall(panes, WALL.cols, WALL.rows);
    const counts = await publicWallCounts(this.#db, this.#activeSince());
    return {
      day,
      nextDrawAt: nextWallDraw(day).toISOString(),
      rows,
      placements: placements.map(({ id, x, y, w, h }) => ({ id, x, y, w, h })),
      panes,
      total: counts.total,
      counts: Object.fromEntries(
        WALL_CATEGORIES.map((c) => [c, counts.byCategory[c] ?? 0]),
      ) as Record<WallCategory, number>,
    };
  }

  /** FR-21.6: every public pane, a page at a time, in the day's order: the wall's order too. */
  async list(query: z.infer<typeof WallListQuerySchema>): Promise<WallList> {
    const first = new Set((await this.#firstRows()).map((r) => r.id));
    const page = query.page ?? 1;
    const { rows, total } = await listPublicWallPanes(this.#db, {
      category: query.category,
      q: query.q,
      day: wallDay(this.#clock.now()),
      activeSince: this.#activeSince(),
      limit: WALL.pageSize,
      offset: (page - 1) * WALL.pageSize,
    });
    return {
      panes: rows.map((r) => cardOf(r, first.has(r.id))),
      total,
      page,
      pages: Math.ceil(total / WALL.pageSize),
    };
  }

  async pane(id: string): Promise<WallCard> {
    const row = await publicWallPane(this.#db, id, this.#activeSince());
    if (row === undefined) throw notFound();
    return cardOf(
      row,
      (await this.#firstRows()).some((r) => r.id === id),
    );
  }

  /**
   * The approved code, for the pane's frame: never a version that is waiting or was sent back.
   * Each load is one "shown" for the owner's counts (FR-21.10); a count that fails is not an
   * answer that fails.
   */
  async code(id: string): Promise<WallCode> {
    const row = await publicWallPane(this.#db, id, this.#activeSince());
    if (row?.live == null) throw notFound();
    await countWallHit(
      this.#db,
      id,
      wallDay(this.#clock.now()),
      'views',
      this.#activeSince(),
    ).catch(() => false);
    return { html: row.live.html, css: row.live.css, js: row.live.js };
  }

  /** FR-21.10: a visitor opened a public pane, or followed its link. Counted, nothing else kept. */
  async hit(id: string, kind: WallHitKind, ip: string | null): Promise<void> {
    await enforce(() =>
      this.#limiter.slidingWindow(`rl:wall:hit:${ip ?? 'unknown'}`, WALL.hitsPerMinute, 60_000),
    );
    const counted = await countWallHit(
      this.#db,
      id,
      wallDay(this.#clock.now()),
      kind === 'open' ? 'opens' : 'clicks',
      this.#activeSince(),
    );
    if (!counted) throw notFound();
  }

  /** The owner's counts: today, and the last seven days with today. */
  async #stats(id: string): Promise<{ today: WallCounts; week: WallCounts }> {
    const now = this.#clock.now();
    const today = wallDay(now);
    const since = wallDay(new Date(now.getTime() - (WALL.statsDays - 1) * DAY_MS));
    const sum = (rows: { views: number; opens: number; clicks: number }[]): WallCounts => ({
      shown: rows.reduce((n, r) => n + r.views, 0),
      opened: rows.reduce((n, r) => n + r.opens, 0),
      clicks: rows.reduce((n, r) => n + r.clicks, 0),
    });
    const rows = await wallStatsSince(this.#db, id, since);
    return { today: sum(rows.filter((r) => r.day === today)), week: sum(rows) };
  }

  /** FR-21.8: anyone may report a public pane; the operator reads the reports. */
  async report(id: string, reason: string, ip: string | null): Promise<void> {
    await enforce(() =>
      this.#limiter.fixedWindow(`rl:wall:report:${ip ?? 'unknown'}`, WALL.reportsPerHour, HOUR_MS),
    );
    if (
      !(await reportWallPane(
        this.#db,
        { wallPaneId: id, reporterId: null, reason },
        this.#activeSince(),
      ))
    )
      throw notFound();
  }

  // --- the day's order (FR-21.5, OQ-160) -------------------------------------------------------

  /**
   * FR-21.15: owners seen since this moment have their panes shown today: 90 days before the
   * day began, so the answer is the same all day and a day's wall keeps its panes.
   */
  #activeSince(): Date {
    return wallActiveSince(wallDay(this.#clock.now()));
  }

  /**
   * Today's first rows: the first page of the day's order, the same for everyone all day. The
   * day's first read also takes every public pane's size from its owner's plan now (FR-21.2) and
   * keeps a row for the day, so it happens once; `wall redraw` drops the row to take them again.
   */
  async #firstRows(): Promise<WallPane[]> {
    const day = wallDay(this.#clock.now());
    if ((await wallDrawOf(this.#db, day)) === undefined) {
      const sizes: { id: string; plan: Plan }[] = [];
      for (const { id, user } of await wallCandidates(this.#db, wallActiveSince(day)))
        sizes.push({ id, plan: await this.#billing.plan(user) });
      await keepWallDraw(this.#db, day, [], sizes);
    }
    const { rows } = await listPublicWallPanes(this.#db, {
      day,
      activeSince: this.#activeSince(),
      limit: WALL.pageSize,
      offset: 0,
    });
    return rows;
  }
}
