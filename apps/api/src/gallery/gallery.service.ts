// The Gallery (FR-13): ready-made panes from @dotpane/gallery. Listing shows what each pane does
// and needs, never its code (FR-13.5). Using one copies it into the user's panes as version 1,
// and can place it on one of their canvases with its settings and secrets (FR-13.3).
import { type GalleryIndexEntry, galleryIndex, readGalleryCode } from '@dotpane/gallery';
import type { Repositories, User } from '@dotpane/db';
import {
  type GalleryEntry,
  type Manifest,
  type UseGalleryPaneRequest,
  type UseGalleryPaneResponseSchema,
  validateProps,
  hasMaxFeatures,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type * as z from 'zod';

import { BillingService } from '../billing/billing.service.ts';
import type { Config } from '../config/env.ts';
import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import { InstancesService } from '../instances/instances.service.ts';
import { parseManifest } from '../panes/manifest.ts';
import { unknownSlots, versionContent } from '../panes/panes.service.ts';
import { CONFIG, REPOS } from '../tokens.ts';

interface Loaded {
  pane: GalleryIndexEntry;
  manifest: Manifest;
  /** Everything but `available`, which depends on the user's plan. */
  entry: Omit<GalleryEntry, 'available'>;
}

@Injectable()
export class GalleryService {
  readonly #repos: Repositories;
  readonly #instances: InstancesService;
  readonly #billing: BillingService;
  readonly #panes: ReadonlyMap<string, Loaded>;

  constructor(
    @Inject(REPOS) repos: Repositories,
    @Inject(CONFIG) config: Config,
    @Inject(InstancesService) instances: InstancesService,
    @Inject(BillingService) billing: BillingService,
  ) {
    this.#repos = repos;
    this.#instances = instances;
    this.#billing = billing;
    // LR-89: the site's teaching examples call a made-up address, so the app doesn't offer them.
    const all = galleryIndex().filter((p) => p.example !== true);
    // Parsed once with the api's own rules; a pane the editor would refuse stops the start.
    this.#panes = new Map(
      all.map((pane) => {
        const parsed = parseManifest(pane.manifest, config.limits.manifestBytes);
        if (!parsed.ok) throw new Error(`gallery: ${pane.slug}/manifest.json is invalid`);
        const entry: Loaded['entry'] = {
          slug: pane.slug,
          name: parsed.value.name,
          summary: pane.summary,
          tags: [...pane.tags],
          refresh: pane.refresh,
          steps: pane.steps.map((s) => ({ ...s })),
          manifest: parsed.value,
          plan: pane.plan,
          extends: pane.extends ?? null,
          note: pane.note ?? null,
          extendedBy: all.filter((p) => p.extends === pane.slug).map((p) => p.slug),
        };
        return [pane.slug, { pane, manifest: parsed.value, entry }];
      }),
    );
  }

  async list(user: User): Promise<GalleryEntry[]> {
    const max = await this.#onMax(user);
    return [...this.#panes.values()].map((p) => withAvailable(p.entry, max));
  }

  async get(user: User, slug: string): Promise<GalleryEntry> {
    const { entry } = this.#loaded(slug);
    return withAvailable(entry, entry.plan === 'max' && (await this.#onMax(user)));
  }

  /**
   * FR-13.3. Everything is checked before anything is written: the settings against the
   * manifest, the slots it declares, the canvas and the secrets being the user's (another
   * user's is 404, SEC-11). The pane and its version 1 are one transaction; if placing it on
   * the canvas then fails, the pane is removed again, so a failed "Use" leaves nothing behind.
   */
  async use(
    user: User,
    slug: string,
    body: UseGalleryPaneRequest,
  ): Promise<z.infer<typeof UseGalleryPaneResponseSchema>> {
    const { pane, manifest } = this.#loaded(slug);
    // FR-13.7: a Max pane is added on Max only; a copy made then keeps running afterwards.
    if (pane.plan === 'max' && !(await this.#onMax(user)))
      throw new AppError(403, 'FORBIDDEN', 'This pane is on the Max plan.');
    const props = body.props ?? {};
    const slots = body.slots ?? {};
    const configured = Object.keys(props).length > 0 || Object.keys(slots).length > 0;
    if (body.canvasId === null && configured)
      throw new AppError(422, 'VALIDATION_FAILED', 'Settings and keys belong to a canvas.', {
        errors: [{ path: 'canvasId', message: 'choose a canvas to use settings or keys' }],
      });
    const propErrors = validateProps(manifest, props);
    if (propErrors.length > 0)
      throw new AppError(422, 'VALIDATION_FAILED', 'Invalid props.', { errors: propErrors });
    const slotErrors = unknownSlots(manifest.secrets, Object.keys(slots));
    if (slotErrors.length > 0)
      throw new AppError(422, 'VALIDATION_FAILED', 'The manifest has no key by that name.', {
        errors: slotErrors,
      });
    if (
      body.canvasId !== null &&
      (await this.#repos.canvases.get(user.id, body.canvasId)) === undefined
    )
      throw notFound();
    const secretIds = [...new Set(Object.values(slots))];
    if (
      secretIds.length > 0 &&
      (await this.#repos.secrets.getMany(user.id, secretIds)).length !== secretIds.length
    )
      throw notFound();

    // Read from disk when used, so the api doesn't keep every pane's code in memory.
    const code = readGalleryCode(pane.slug);
    const created = await this.#repos.panes.create(
      user.id,
      { name: body.name, ...code, manifestText: pane.manifest, gallerySlug: pane.slug },
      {
        limit: (await this.#billing.limits(user)).limits.panesPerUser,
        version: versionContent(code, manifest),
      },
    );
    if (body.canvasId === null) return { paneId: created.id, instanceId: null };

    let instanceId: string | undefined;
    try {
      instanceId = (await this.#instances.create(user, body.canvasId, { paneId: created.id })).id;
      if (Object.keys(props).length > 0) await this.#instances.updateProps(user, instanceId, props);
      if (secretIds.length > 0) await this.#instances.setBindings(user, instanceId, slots);
    } catch (e) {
      if (instanceId !== undefined) await this.#repos.instances.remove(user.id, instanceId);
      await this.#repos.panes.remove(user.id, created.id);
      throw e;
    }
    return { paneId: created.id, instanceId };
  }

  async #onMax(user: User): Promise<boolean> {
    return hasMaxFeatures(await this.#billing.plan(user));
  }

  #loaded(slug: string): Loaded {
    const loaded = this.#panes.get(slug);
    if (loaded === undefined) throw notFound();
    return loaded;
  }
}

function withAvailable(entry: Loaded['entry'], onMax: boolean): GalleryEntry {
  return { ...entry, available: entry.plan === 'pro' || onMax };
}
