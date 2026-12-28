// Instances: placement, props, bindings and the runtime payload (FR-05, FR-04.7, TDD §5.2).
import { type Instance, type Repositories, RepositoryConflict, type User } from '@dotpane/db';
import {
  type BindingsResponseSchema,
  type InstanceUpdateSchema,
  type CreateInstanceRequestSchema,
  type FrameQuerySchema,
  type InstanceFrameRuntimeSchema,
  type InstanceRuntimeSchema,
  type InstanceSummarySchema,
  type JsonValue,
  effectiveProps,
  picturesFor,
  validateProps,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type * as z from 'zod';

import { BillingService } from '../billing/billing.service.ts';
import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import { paneSizeOf, placeInstance } from '../layout/validate.ts';
import { effectiveVersion, paneHeld } from './effective.ts';
import { storedManifest } from '../panes/manifest.ts';
import { unknownSlots } from '../panes/panes.service.ts';
import { REPOS } from '../tokens.ts';

type InstanceSummary = z.infer<typeof InstanceSummarySchema>;

/** Placement is computed against a layout version; a concurrent change retries it this often. */
const PLACEMENT_ATTEMPTS = 5;

export function instanceSummary(
  instance: Instance,
  pane: { name: string; latestVersionNumber: number | null },
  bindings: Readonly<Record<string, string>>,
): InstanceSummary {
  return {
    id: instance.id,
    paneId: instance.paneId,
    paneName: pane.name,
    versionNumber: instance.pinnedVersionNumber ?? pane.latestVersionNumber,
    x: instance.x,
    y: instance.y,
    w: instance.w,
    h: instance.h,
    props: instance.props as Record<string, JsonValue>,
    bindings: { ...bindings },
  };
}

const slotMap = (rows: readonly { slot: string; secretId: string }[]) =>
  Object.fromEntries(rows.map((r) => [r.slot, r.secretId]));

@Injectable()
export class InstancesService {
  readonly #repos: Repositories;
  readonly #billing: BillingService;

  constructor(@Inject(REPOS) repos: Repositories, @Inject(BillingService) billing: BillingService) {
    this.#billing = billing;
    this.#repos = repos;
  }

  /**
   * FR-05.1. The pane needs a saved version (OQ-29). Without a position it lands at the first
   * free spot for its default size. The spot is computed against a layout version that the
   * repository re-checks under the canvas lock, so concurrent adds never overlap.
   */
  async create(
    user: User,
    canvasId: string,
    body: z.infer<typeof CreateInstanceRequestSchema>,
  ): Promise<InstanceSummary> {
    if ((await this.#repos.canvases.get(user.id, canvasId)) === undefined) throw notFound();
    const pane = await this.#repos.panes.get(user.id, body.paneId);
    if (pane === undefined) throw notFound();
    const version = await this.#repos.versions.latest(user.id, pane.id);
    if (version === undefined)
      throw new AppError(422, 'VALIDATION_FAILED', 'Save a version of this pane first.', {
        errors: [{ path: 'paneId', message: 'the pane has no saved version' }],
      });
    const size = paneSizeOf(storedManifest(version.manifest));
    const limit = (await this.#billing.limits(user)).limits.instancesPerCanvas;

    for (let attempt = 1; ; attempt += 1) {
      const canvas = await this.#repos.canvases.get(user.id, canvasId);
      if (canvas === undefined) throw notFound();
      const existing = await this.#repos.instances.listByCanvas(user.id, canvasId);
      if (existing.length >= limit) throw new RepositoryConflict('limit_reached');
      const placement = placeInstance(
        existing.map((e) => e.instance),
        size,
        canvas.kind === 'board' ? null : canvas.columns,
        body,
      );
      if (!placement.ok)
        throw new AppError(409, 'LAYOUT_INVALID', 'The pane does not fit there.', {
          errors: placement.errors,
        });
      try {
        const instance = await this.#repos.instances.create(
          user.id,
          canvasId,
          { paneId: pane.id, ...placement.rect },
          { limit, expectedLayoutVersion: canvas.layoutVersion },
        );
        if (instance === undefined) throw notFound();
        return instanceSummary(instance, pane, {});
      } catch (e) {
        const retry =
          e instanceof RepositoryConflict &&
          e.reason === 'layout_conflict' &&
          attempt < PLACEMENT_ATTEMPTS;
        if (!retry) throw e;
      }
    }
  }

  /** FR-05.2: props replace the stored ones and must match the effective manifest. */
  async updateProps(
    user: User,
    instanceId: string,
    props: Readonly<Record<string, unknown>>,
  ): Promise<InstanceSummary> {
    const { row, manifest } = await effectiveVersion(this.#repos, user.id, instanceId);
    const errors = validateProps(manifest, props);
    if (errors.length > 0)
      throw new AppError(422, 'VALIDATION_FAILED', 'Invalid props.', { errors });
    const updated = await this.#repos.instances.updateProps(user.id, instanceId, { ...props });
    if (updated === undefined) throw notFound();
    const bindings = await this.#repos.bindings.listForInstance(user.id, instanceId);
    return instanceSummary(updated, row.pane, slotMap(bindings));
  }

  async remove(user: User, instanceId: string): Promise<void> {
    if (!(await this.#repos.instances.remove(user.id, instanceId))) throw notFound();
  }

  /**
   * FR-05.2. Every slot must be declared by the effective manifest; a secret that isn't the
   * user's is 404, exactly like a missing one (SEC-11, TC-IDOR-004).
   */
  async setBindings(
    user: User,
    instanceId: string,
    slots: Readonly<Record<string, string | null>>,
  ): Promise<z.infer<typeof BindingsResponseSchema>> {
    const { manifest } = await effectiveVersion(this.#repos, user.id, instanceId);
    const errors = unknownSlots(manifest.secrets, Object.keys(slots));
    if (errors.length > 0)
      throw new AppError(422, 'VALIDATION_FAILED', 'The manifest has no key by that name.', {
        errors,
      });
    if (!(await this.#repos.bindings.setForInstance(user.id, instanceId, slots))) throw notFound();
    return { slots: slotMap(await this.#repos.bindings.listForInstance(user.id, instanceId)) };
  }

  /**
   * LR-59 (OQ-114): a placement with keys stays on the version they were connected to. This is the
   * pane's newer version, if one waits, and the hosts and secret slots it adds.
   */
  async pendingUpdate(
    user: User,
    instanceId: string,
  ): Promise<z.infer<typeof InstanceUpdateSchema>> {
    const { row, manifest } = await effectiveVersion(this.#repos, user.id, instanceId);
    const pinned = row.instance.pinnedVersionNumber;
    const latest = row.pane.latestVersionNumber;
    const none = { version: null, addedHosts: [], addedSlots: [] };
    if (pinned === null || latest === null || latest <= pinned) return none;
    const newer = await this.#repos.versions.get(user.id, row.pane.id, latest);
    if (newer === undefined) return none;
    const next = storedManifest(newer.manifest);
    return {
      version: latest,
      addedHosts: next.network.filter((h) => !manifest.network.includes(h)).sort(),
      addedSlots: Object.keys(next.secrets)
        .filter((s) => !Object.hasOwn(manifest.secrets, s))
        .sort(),
    };
  }

  /** LR-59: the user accepts `version`, the one they were shown; anything newer since is 409. */
  async acceptUpdate(user: User, instanceId: string, version: number): Promise<InstanceSummary> {
    const { row } = await effectiveVersion(this.#repos, user.id, instanceId);
    if (!(await this.#repos.instances.acceptVersion(user.id, instanceId, version)))
      throw new AppError(
        409,
        'VALIDATION_FAILED',
        'This pane has another version since. Look at what it adds first.',
      );
    const bindings = await this.#repos.bindings.listForInstance(user.id, instanceId);
    return instanceSummary(
      { ...row.instance, pinnedVersionNumber: version },
      row.pane,
      slotMap(bindings),
    );
  }

  /**
   * GET /instances/:id/runtime (FR-04.7, OQ-30). Code of the effective version, props with the
   * manifest applied, and the names of bound slots the manifest still declares. Never a secret
   * value (SEC-03): only slot names leave the server.
   */
  /** The runtime payload, and what the pane's frame may load (SEC-32). */
  async runtime(
    user: User,
    instanceId: string,
  ): Promise<z.infer<typeof InstanceFrameRuntimeSchema>> {
    const { row, version, manifest } = await effectiveVersion(this.#repos, user.id, instanceId);
    if (row.pane.heldAt !== null) throw paneHeld();
    const bindings = await this.#repos.bindings.listForInstance(user.id, instanceId);
    return {
      versionNumber: version.number,
      html: version.html,
      css: version.css,
      js: version.js,
      manifest,
      props: effectiveProps(manifest, row.instance.props) as Record<string, JsonValue>,
      boundSlots: bindings
        .map((b) => b.slot)
        .filter((slot) => Object.hasOwn(manifest.secrets, slot))
        .sort(),
      pictures: picturesFor(row.pane),
    };
  }
}

/**
 * What a runtime route answers: with `?frame=1` the payload as it is, otherwise without what the
 * frame may load, which is the shape the web app from before SEC-32 accepts (OQ-106).
 */
export function runtimeAnswer(
  runtime: z.infer<typeof InstanceFrameRuntimeSchema>,
  query: z.infer<typeof FrameQuerySchema>,
): z.infer<typeof InstanceFrameRuntimeSchema> | z.infer<typeof InstanceRuntimeSchema> {
  if (query.frame === '1') return runtime;
  const plain: Partial<z.infer<typeof InstanceFrameRuntimeSchema>> = { ...runtime };
  delete plain.pictures;
  return plain as z.infer<typeof InstanceRuntimeSchema>;
}
