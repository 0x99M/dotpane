// Read-only links to a canvas (FR-17, OQ-103, SEC-29). The owner makes, changes and ends a link
// (Pro and up). Anyone with the link reads the canvas's layout and the code of the panes it
// shows, and their panes' calls go through the proxy as the owner, limited to repeating GETs the
// owner's own placements made (ProxyService, `share: true`). Never reachable through a link: the
// owner's identity, secret ids or values, settings data, pane storage, a pane bought in the
// Marketplace (SEC-26), or any other canvas. Every failure is the same 404, so a link that never
// existed, was replaced, was ended, or whose owner left Pro looks the same.
import {
  type Db,
  type Repositories,
  type User,
  deleteShare,
  replaceShare,
  setShareBlur,
  shareById,
  shareForCanvas,
  type CanvasShare,
  joinLinkShare,
} from '@dotpane/db';
import {
  type CanvasShareStateSchema,
  type CanvasView,
  isMarketplaceCopy,
  type ProxyResponse,
  type SharedCanvasSchema,
  type ShareProxyRequestSchema,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type * as z from 'zod';

import { BillingService } from '../billing/billing.service.ts';
import { canvasView } from '../canvases/canvases.service.ts';
import type { Config } from '../config/env.ts';
import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import { InstancesService } from '../instances/instances.service.ts';
import { ProxyService } from '../proxy/proxy.service.ts';
import { enforce, type RateLimiter } from '../ratelimit/rate-limiter.ts';
import { CONFIG, DB, RATE_LIMITER, REPOS } from '../tokens.ts';
import { sharedCanvas } from './shared-canvas.ts';
import { shareIdFromToken, shareToken } from './share-token.ts';

/** Per address: opening links and loading their panes' code. */
export const SHARE_READS_PER_MINUTE = 120;
/** Per link: viewers' calls, on top of the owner's own limits and the one-minute cache. */
export const SHARE_CALLS_PER_MINUTE = 240;

interface Resolved {
  share: CanvasShare;
  owner: User;
}

@Injectable()
export class SharesService {
  readonly #db: Db;
  readonly #repos: Repositories;
  readonly #config: Config;
  readonly #billing: BillingService;
  readonly #instances: InstancesService;
  readonly #proxy: ProxyService;
  readonly #limiter: RateLimiter;

  constructor(
    @Inject(DB) db: Db,
    @Inject(REPOS) repos: Repositories,
    @Inject(CONFIG) config: Config,
    @Inject(BillingService) billing: BillingService,
    @Inject(InstancesService) instances: InstancesService,
    @Inject(ProxyService) proxy: ProxyService,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
  ) {
    this.#db = db;
    this.#repos = repos;
    this.#config = config;
    this.#billing = billing;
    this.#instances = instances;
    this.#proxy = proxy;
    this.#limiter = limiter;
  }

  // --- the owner ------------------------------------------------------------------------------

  async state(user: User, canvasId: string): Promise<z.infer<typeof CanvasShareStateSchema>> {
    if ((await this.#repos.canvases.get(user.id, canvasId)) === undefined) throw notFound();
    const [share, plan] = await Promise.all([
      shareForCanvas(this.#db, user.id, canvasId),
      this.#billing.plan(user),
    ]);
    return { share: share === undefined ? null : this.#dto(share), available: plan !== 'free' };
  }

  /** A new link (the old one, if any, stops working). Pro and up. */
  async create(
    user: User,
    canvasId: string,
    blur: boolean,
    keys?: CanvasShare['keys'],
  ): Promise<z.infer<typeof CanvasShareStateSchema>> {
    if ((await this.#billing.plan(user)) === 'free')
      throw new AppError(403, 'FORBIDDEN', 'Read-only links are on Pro and up.');
    const share = await replaceShare(this.#db, user.id, canvasId, blur, keys);
    if (share === undefined) throw notFound();
    return { share: this.#dto(share), available: true };
  }

  async update(
    user: User,
    canvasId: string,
    blur: boolean,
  ): Promise<z.infer<typeof CanvasShareStateSchema>> {
    const share = await setShareBlur(this.#db, user.id, canvasId, blur);
    if (share === undefined) throw notFound();
    return { share: this.#dto(share), available: (await this.#billing.plan(user)) !== 'free' };
  }

  async remove(user: User, canvasId: string): Promise<void> {
    if (!(await deleteShare(this.#db, user.id, canvasId))) throw notFound();
  }

  #dto(share: CanvasShare) {
    return {
      url: `${this.#config.appOrigin}/v/${shareToken(share.id, this.#config.authCookieSecret)}`,
      blur: share.blur,
      createdAt: share.createdAt.toISOString(),
    };
  }

  // --- anyone with the link -------------------------------------------------------------------

  /** The link and its owner, while the link works; any key choice. */
  async #link(token: string): Promise<Resolved> {
    const id = shareIdFromToken(token, this.#config.authCookieSecret);
    if (id === undefined) throw notFound();
    const share = await shareById(this.#db, id);
    if (share === undefined) throw notFound();
    const owner = await this.#repos.users.get(share.userId);
    // A link works only while its owner is on Pro or up (FR-17.1).
    // LR-01: nor while the owner's account is switched off.
    if (owner === undefined) throw notFound();
    if (owner.disabledAt !== null) throw notFound();
    if ((await this.#billing.plan(owner)) === 'free') throw notFound();
    return { share, owner };
  }

  /**
   * A link anyone can open without signing in: one on the owner's keys. A link on viewers' own
   * keys reveals nothing here (SEC-31); its viewers sign in and join it (FR-20.4).
   */
  async #resolve(token: string): Promise<Resolved> {
    const resolved = await this.#link(token);
    if (resolved.share.keys !== 'owner') throw notFound();
    return resolved;
  }

  /** Whose keys a working link's panes use, so the page knows whether to ask for sign-in. */
  async keys(token: string, ip: string | null): Promise<{ keys: CanvasShare['keys'] }> {
    await this.#read(ip);
    return { keys: (await this.#link(token)).share.keys };
  }

  /**
   * FR-20.4: a signed-in viewer joins a link on viewers' own keys; it then shows under Shared with
   * you, and opens at /s/<id>.
   */
  async join(user: User, token: string, ip: string | null): Promise<{ id: string }> {
    await this.#read(ip);
    const { share } = await this.#link(token);
    if (share.keys !== 'viewer') throw notFound();
    if (share.userId === user.id)
      throw new AppError(403, 'FORBIDDEN', 'This is your own canvas. Open it from your canvases.');
    await joinLinkShare(this.#db, share.id, user.id);
    return { id: share.id };
  }

  /** A placement the link shows: on its canvas, and not a Marketplace copy (SEC-26). */
  async #shown({ share, owner }: Resolved, instanceId: string) {
    const row = await this.#repos.instances.get(owner.id, instanceId);
    if (row?.canvas.id !== share.canvasId || isMarketplaceCopy(row.pane)) throw notFound();
  }

  async #read(ip: string | null) {
    await enforce(() =>
      this.#limiter.slidingWindow(`rl:share:${ip ?? 'unknown'}`, SHARE_READS_PER_MINUTE, 60_000),
    );
  }

  async canvas(token: string, ip: string | null): Promise<z.infer<typeof SharedCanvasSchema>> {
    await this.#read(ip);
    const { share, owner } = await this.#resolve(token);
    return sharedCanvas(this.#repos, owner.id, share.canvasId, share.blur);
  }

  /** FR-23.6: the owner's view settings for the canvas, for a link anyone can open. */
  async view(token: string, ip: string | null): Promise<CanvasView> {
    await this.#read(ip);
    const { share, owner } = await this.#resolve(token);
    return canvasView(this.#repos, owner.id, share.canvasId);
  }

  async runtime(token: string, instanceId: string, ip: string | null) {
    await this.#read(ip);
    const resolved = await this.#resolve(token);
    await this.#shown(resolved, instanceId);
    return this.#instances.runtime(resolved.owner, instanceId);
  }

  async proxy(
    token: string,
    body: z.infer<typeof ShareProxyRequestSchema>,
    requestId: string,
  ): Promise<ProxyResponse> {
    const resolved = await this.#resolve(token);
    await enforce(() =>
      this.#limiter.slidingWindow(
        `rl:share-calls:${resolved.share.id}`,
        SHARE_CALLS_PER_MINUTE,
        60_000,
      ),
    );
    await this.#shown(resolved, body.instanceId);
    return this.#proxy.proxy(
      resolved.owner,
      { context: { type: 'instance', instanceId: body.instanceId }, request: body.request },
      requestId,
      { share: true },
    );
  }
}
