// Canvases shared with the signed-in user (FR-20.4–FR-20.10, OQ-107, SEC-31): people shares that
// name their address and links on viewers' own keys they joined. Read-only always. On the owner's
// keys a viewer's panes only repeat the owner's GETs, as on a link (FR-17.3); on their own keys
// the calls are the viewer's, with their secrets and their plan's limits, GET and HEAD only, to
// hosts they approved. Anything the viewer can't open is the same 404.
import {
  type Db,
  type Repositories,
  type User,
  type ViewerShareRow,
  ensureShareViewer,
  leaveShare,
  markShareOpened,
  setShareViewerKeys,
  shareForViewer,
  sharesForViewer,
  shareViewerKeyMap,
} from '@dotpane/db';
import {
  type CanvasView,
  type InstanceFrameRuntimeSchema,
  isMarketplaceCopy,
  type ProxyResponse,
  type PutViewerKeysRequestSchema,
  SHARING,
  type SharedNeedsResponseSchema,
  type SharedWithMeResponseSchema,
  type ShareProxyRequestSchema,
  type ViewerCanvasSchema,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type * as z from 'zod';

import { BillingService } from '../billing/billing.service.ts';
import { canvasView } from '../canvases/canvases.service.ts';
import type { Clock } from '../clock.ts';
import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import { InstancesService } from '../instances/instances.service.ts';
import { ProxyService } from '../proxy/proxy.service.ts';
import { enforce, type RateLimiter } from '../ratelimit/rate-limiter.ts';
import { CLOCK, DB, RATE_LIMITER, REPOS } from '../tokens.ts';
import { sharingLimits } from './people.service.ts';
import { SHARE_CALLS_PER_MINUTE } from './shares.service.ts';
import { canvasNeeds, sharedCanvas } from './shared-canvas.ts';

@Injectable()
export class ViewerService {
  readonly #db: Db;
  readonly #repos: Repositories;
  readonly #clock: Clock;
  readonly #billing: BillingService;
  readonly #instances: InstancesService;
  readonly #proxy: ProxyService;
  readonly #limiter: RateLimiter;

  constructor(
    @Inject(DB) db: Db,
    @Inject(REPOS) repos: Repositories,
    @Inject(CLOCK) clock: Clock,
    @Inject(BillingService) billing: BillingService,
    @Inject(InstancesService) instances: InstancesService,
    @Inject(ProxyService) proxy: ProxyService,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
  ) {
    this.#db = db;
    this.#repos = repos;
    this.#clock = clock;
    this.#billing = billing;
    this.#instances = instances;
    this.#proxy = proxy;
    this.#limiter = limiter;
  }

  /** FR-20.10: people shares need the owner on Max or Ultra; links, on Pro or up. */
  async #paused(row: ViewerShareRow, owner: User | undefined): Promise<boolean> {
    // LR-01: a switched-off owner's shares show as paused.
    if (owner === undefined) return true;
    if (owner.disabledAt !== null) return true;
    const plan = await this.#billing.plan(owner);
    return row.kind === 'people' ? sharingLimits(plan).groups === 0 : plan === 'free';
  }

  async list(user: User): Promise<z.infer<typeof SharedWithMeResponseSchema>> {
    const rows = await sharesForViewer(this.#db, user);
    const shares = [];
    for (const row of rows) {
      const owner = await this.#repos.users.get(row.ownerId);
      shares.push({
        id: row.id,
        kind: row.kind,
        canvasName: row.canvasName,
        ownerEmail: row.kind === 'people' ? (owner?.email ?? null) : null,
        keys: row.keys,
        isNew: row.viewer?.openedAt == null,
        paused: await this.#paused(row, owner),
      });
    }
    return { shares };
  }

  /**
   * OQ-116: which shares wait for the viewer's keys. Only a share on viewers' own keys that
   * isn't paused can: one of its slots has no key of theirs, or it reaches a host they haven't
   * approved. Reading this opens nothing: a share stays new until its canvas is opened.
   */
  async needs(user: User): Promise<z.infer<typeof SharedNeedsResponseSchema>> {
    const rows = await sharesForViewer(this.#db, user);
    const shares = [];
    for (const row of rows) {
      let needsKeys = false;
      if (row.keys === 'viewer') {
        const owner = await this.#repos.users.get(row.ownerId);
        if (owner !== undefined && !(await this.#paused(row, owner))) {
          const canvas = await sharedCanvas(this.#repos, owner.id, row.canvasId, row.blur);
          const needs = await canvasNeeds(this.#repos, owner.id, row.canvasId, canvas);
          const approved = row.viewer?.approvedHosts ?? null;
          const keys =
            row.viewer == null
              ? new Map<string, string>()
              : await shareViewerKeyMap(this.#db, row.viewer.id);
          needsKeys =
            approved === null ||
            !needs.hosts.every((h) => approved.includes(h)) ||
            ![...needs.slots.keys()].every((slot) => keys.has(slot));
        }
      }
      shares.push({ id: row.id, needsKeys });
    }
    return { shares };
  }

  /** The share, its owner and the viewer's row, or 404; refused while paused when `running`. */
  async #open(user: User, shareId: string, running: boolean) {
    const row = await shareForViewer(this.#db, user, shareId);
    if (row === undefined) throw notFound();
    const owner = await this.#repos.users.get(row.ownerId);
    const paused = await this.#paused(row, owner);
    if (owner === undefined || (running && paused)) throw notFound();
    const viewer = row.viewer ?? (await ensureShareViewer(this.#db, row, user.id));
    return { row, owner, viewer, paused };
  }

  async canvas(user: User, shareId: string): Promise<z.infer<typeof ViewerCanvasSchema>> {
    const { row, owner, viewer, paused } = await this.#open(user, shareId, false);
    await markShareOpened(this.#db, viewer.id, this.#clock.now());
    const base = {
      id: row.id,
      kind: row.kind,
      ownerEmail: row.kind === 'people' ? owner.email : null,
      keys: row.keys,
      paused,
    };
    const empty = { slots: [], hosts: [], newHosts: [], keysReady: false };
    if (paused)
      return {
        ...base,
        canvas: null,
        minRefreshSeconds: SHARING.ownerKeysMinRefreshSeconds,
        ...empty,
      };
    const canvas = await sharedCanvas(this.#repos, owner.id, row.canvasId, row.blur);
    if (row.keys === 'owner')
      return {
        ...base,
        canvas,
        minRefreshSeconds: SHARING.ownerKeysMinRefreshSeconds,
        ...empty,
      };
    const [needs, keys, { limits }] = await Promise.all([
      canvasNeeds(this.#repos, owner.id, row.canvasId, canvas),
      shareViewerKeyMap(this.#db, viewer.id),
      this.#billing.limits(user),
    ]);
    const approved = new Set(viewer.approvedHosts ?? []);
    const newHosts = needs.hosts.filter((h) => !approved.has(h));
    const slots = [...needs.slots.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([slot, need]) => ({
        slot,
        hosts: [...need.hosts].sort(),
        panes: [...need.panes].sort(),
        secretId: keys.get(slot) ?? null,
      }));
    return {
      ...base,
      canvas,
      minRefreshSeconds: limits.minRefreshSeconds,
      slots,
      hosts: needs.hosts,
      newHosts,
      keysReady:
        viewer.approvedHosts !== null &&
        newHosts.length === 0 &&
        slots.every((s) => s.secretId !== null),
    };
  }

  /**
   * LR-40: on the viewer's own keys, nothing runs while any host the canvas can reach is one the
   * viewer hasn't approved: panes pass data to each other, so the whole canvas counts, not only
   * the pane asking, and a frame is never given a host they didn't see.
   */
  async #approvedAll(ownerId: string, row: ViewerShareRow, approved: readonly string[] | null) {
    const canvas = await sharedCanvas(this.#repos, ownerId, row.canvasId, row.blur);
    const needs = await canvasNeeds(this.#repos, ownerId, row.canvasId, canvas);
    const ok = new Set(approved ?? []);
    if (approved === null || !needs.hosts.every((h) => ok.has(h)))
      throw new AppError(
        403,
        'FORBIDDEN',
        'This canvas can now reach a host you haven’t approved. Review it before your keys are used.',
      );
  }

  /** A placement the share shows: on its canvas, and not a Marketplace copy (SEC-26). */
  async #shown(ownerId: string, canvasId: string, instanceId: string) {
    const row = await this.#repos.instances.get(ownerId, instanceId);
    if (row?.canvas.id !== canvasId || isMarketplaceCopy(row.pane)) throw notFound();
  }

  /** FR-23.6: the owner's view settings, while the share is running (a paused one shows nothing). */
  async view(user: User, shareId: string): Promise<CanvasView> {
    const { row, owner } = await this.#open(user, shareId, true);
    return canvasView(this.#repos, owner.id, row.canvasId);
  }

  async runtime(
    user: User,
    shareId: string,
    instanceId: string,
  ): Promise<z.infer<typeof InstanceFrameRuntimeSchema>> {
    const { row, owner, viewer } = await this.#open(user, shareId, true);
    await this.#shown(owner.id, row.canvasId, instanceId);
    if (row.keys === 'viewer') await this.#approvedAll(owner.id, row, viewer.approvedHosts);
    const runtime = await this.#instances.runtime(owner, instanceId);
    // The owner's bindings are none of the viewer's business; on their own keys, theirs count.
    const keys = row.keys === 'viewer' ? await shareViewerKeyMap(this.#db, viewer.id) : new Map();
    return {
      ...runtime,
      boundSlots: Object.keys(runtime.manifest.secrets)
        .filter((slot) => keys.has(slot))
        .sort(),
      // SEC-32: on the viewer's own keys every pane is someone else's code, the owner's.
      pictures: row.keys === 'viewer' ? 'declared' : runtime.pictures,
    };
  }

  async proxy(
    user: User,
    shareId: string,
    body: z.infer<typeof ShareProxyRequestSchema>,
    requestId: string,
  ): Promise<ProxyResponse> {
    const { row, owner, viewer } = await this.#open(user, shareId, true);
    await this.#shown(owner.id, row.canvasId, body.instanceId);
    const request = {
      context: { type: 'instance' as const, instanceId: body.instanceId },
      request: body.request,
    };
    if (row.keys === 'viewer') await this.#approvedAll(owner.id, row, viewer.approvedHosts);
    if (row.keys === 'viewer')
      return this.#proxy.proxy(user, request, requestId, {
        borrowed: {
          ownerId: owner.id,
          keys: await shareViewerKeyMap(this.#db, viewer.id),
          approvedHosts: viewer.approvedHosts ?? [],
        },
      });
    // The owner's keys: a repeat of the owner's own GETs, counted against the owner (FR-17.3).
    await enforce(() =>
      this.#limiter.slidingWindow(`rl:share-calls:${row.id}`, SHARE_CALLS_PER_MINUTE, 60_000),
    );
    try {
      return await this.#proxy.proxy(owner, request, requestId, { share: true });
    } catch (e) {
      // Say whose calls ran out (FR-20.10): the viewer can't do anything about it.
      if (e instanceof AppError && e.code === 'QUOTA_EXCEEDED')
        throw new AppError(429, 'QUOTA_EXCEEDED', 'The owner’s calls for this month are used up.');
      throw e;
    }
  }

  /** FR-20.5, FR-20.6: the viewer's secrets for the slots, and the hosts they approve. */
  async putKeys(
    user: User,
    shareId: string,
    body: z.infer<typeof PutViewerKeysRequestSchema>,
  ): Promise<z.infer<typeof ViewerCanvasSchema>> {
    const { row, owner, viewer } = await this.#open(user, shareId, true);
    if (row.keys !== 'viewer')
      throw new AppError(409, 'VALIDATION_FAILED', 'This canvas runs on its owner’s keys.');
    const canvas = await sharedCanvas(this.#repos, owner.id, row.canvasId, row.blur);
    const needs = await canvasNeeds(this.#repos, owner.id, row.canvasId, canvas);
    const unknown = body.keys.find((k) => !needs.slots.has(k.slot));
    if (unknown !== undefined)
      throw new AppError(400, 'VALIDATION_FAILED', `This canvas has no slot ${unknown.slot}.`);
    if (!(await setShareViewerKeys(this.#db, viewer, body.keys, body.hosts))) throw notFound();
    return this.canvas(user, shareId);
  }

  /** FR-20.8: hides it from the viewer and forgets their keys for it (their secrets stay). */
  async leave(user: User, shareId: string): Promise<void> {
    const { viewer } = await this.#open(user, shareId, false);
    await leaveShare(this.#db, viewer.id, this.#clock.now());
  }
}
