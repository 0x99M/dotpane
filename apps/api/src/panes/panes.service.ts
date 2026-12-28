// Panes, drafts and versions (FR-04, TDD §5.2). Every repository call is scoped to the session
// user; another user's pane is indistinguishable from a missing one (SEC-11).
import { sha256Hex } from '@dotpane/crypto';
import {
  copyListings,
  type Db,
  keepCopy,
  listingSummaries,
  type Pane,
  type Repositories,
  type User,
} from '@dotpane/db';
import { galleryIndex, readGalleryCode } from '@dotpane/gallery';
import {
  type Plan,
  type BindingsResponseSchema,
  type CreatePaneRequestSchema,
  type ImportPanesResponseSchema,
  type Manifest,
  type PaneDetailSchema,
  type PaneFrameDetail,
  type PanePlacesResponseSchema,
  type PaneSummarySchema,
  type PaneVersionSchema,
  type PanesFile,
  type PutDraftRequestSchema,
  type SaveDraftResponseSchema,
  type SaveVersionResponseSchema,
  type WriteHostsSchema,
  PANE,
  PANE_FILE,
  canonicalJson,
  checkCodeSize,
  utf8ByteLength,
  hasMaxFeatures,
  picturesFor,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type * as z from 'zod';

import type { Config } from '../config/env.ts';
import { notFound } from '../http/params.ts';
import { AppError, type FieldError } from '../http/problem.ts';
import { BillingService } from '../billing/billing.service.ts';
import { enforce, type RateLimiter } from '../ratelimit/rate-limiter.ts';
import { CONFIG, DB, RATE_LIMITER, REPOS } from '../tokens.ts';
import { parseManifest, storedManifest } from './manifest.ts';
import { templateFiles } from './templates.ts';

type PaneDetail = z.infer<typeof PaneDetailSchema>;
type Draft = z.infer<typeof PutDraftRequestSchema>;
type Slots = Readonly<Record<string, string | null>>;

const slotMap = (rows: readonly { slot: string; secretId: string }[]) =>
  Object.fromEntries(rows.map((r) => [r.slot, r.secretId]));

/** A Marketplace copy's listing (FR-15.7): null for any other pane. */
function copyOf(
  listingId: string | null,
  version: number | null,
  copies: Map<string, { latestVersion: number | null; handle: string | null }>,
) {
  if (listingId === null || version === null) return null;
  const l = copies.get(listingId);
  const latest = l?.latestVersion ?? null;
  return {
    id: listingId,
    version,
    latestVersion: latest !== null && latest > version ? latest : null,
    sellerHandle: l?.handle ?? null,
  };
}

@Injectable()
export class PanesService {
  readonly #repos: Repositories;
  readonly #config: Config;
  readonly #billing: BillingService;
  readonly #db: Db;
  readonly #limiter: RateLimiter;

  constructor(
    @Inject(REPOS) repos: Repositories,
    @Inject(CONFIG) config: Config,
    @Inject(BillingService) billing: BillingService,
    @Inject(DB) db: Db,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
  ) {
    this.#db = db;
    this.#limiter = limiter;
    this.#repos = repos;
    this.#config = config;
    this.#billing = billing;
  }

  async list(user: User): Promise<z.infer<typeof PaneSummarySchema>[]> {
    const rows = await this.#repos.panes.list(user.id);
    const plan = rows.length > 0 ? await this.#billing.plan(user) : 'free';
    const copies = await copyListings(
      this.#db,
      rows.flatMap((r) => (r.listingId === null ? [] : [r.listingId])),
    );
    return rows.map(({ listingId, listingVersion, ...r }) => ({
      ...r,
      updatedAt: r.updatedAt.toISOString(),
      locked: isLocked(r, plan),
      listing: copyOf(listingId, listingVersion, copies),
    }));
  }

  /**
   * OQ-116: for My panes, the canvases each pane is on and, for a pane the user didn't write, one
   * line on what it does (the Gallery's, or the listing's).
   */
  async places(user: User): Promise<z.infer<typeof PanePlacesResponseSchema>> {
    const [rows, placed] = await Promise.all([
      this.#repos.panes.list(user.id),
      this.#repos.panes.places(user.id),
    ]);
    const bought = await listingSummaries(
      this.#db,
      rows.flatMap((r) => (r.listingId === null ? [] : [r.listingId])),
    );
    const gallery = new Map(galleryIndex().map((p) => [p.slug, p.summary]));
    return {
      panes: rows.map((r) => ({
        paneId: r.id,
        summary:
          (r.listingId === null ? undefined : bought.get(r.listingId)) ??
          (r.gallerySlug === null ? undefined : gallery.get(r.gallerySlug)) ??
          null,
        canvases: placed
          .filter((p) => p.paneId === r.id)
          .map((p) => ({ id: p.canvasId, name: p.canvasName })),
      })),
    };
  }

  /** FR-04.1, FR-04.9 (the limit is checked atomically in the repository). */
  async create(user: User, body: z.infer<typeof CreatePaneRequestSchema>): Promise<PaneDetail> {
    const { limits } = await this.#billing.limits(user);
    const files = templateFiles(body.template, body.name);
    const pane = await this.#repos.panes.create(
      user.id,
      {
        name: body.name,
        html: files.html,
        css: files.css,
        js: files.js,
        manifestText: files.manifest,
      },
      { limit: limits.panesPerUser },
    );
    return this.#detail(user, pane);
  }

  async detail(user: User, paneId: string): Promise<PaneDetail> {
    return this.#detail(user, await this.#pane(user, paneId));
  }

  /** `GET /v1/panes/:id?frame=1`: the pane, and what its preview's frame may load (SEC-32). */
  async frameDetail(user: User, paneId: string): Promise<PaneFrameDetail> {
    const pane = await this.#pane(user, paneId);
    return { ...(await this.#detail(user, pane)), pictures: picturesFor(pane) };
  }

  async rename(user: User, paneId: string, name: string): Promise<PaneDetail> {
    const pane = await this.#repos.panes.rename(user.id, paneId, name);
    if (pane === undefined) throw notFound();
    return this.#detail(user, pane);
  }

  /** FR-04.3 autosave. Any manifest text is stored as typed (OQ-26); only sizes are checked. */
  async saveDraft(
    user: User,
    paneId: string,
    draft: Draft,
  ): Promise<z.infer<typeof SaveDraftResponseSchema>> {
    await this.#unlocked(user, paneId);
    const tooBig = this.#sizeIssues(draft, draft.manifest);
    if (tooBig.length > 0) throw sizeError(tooBig);
    const basedOn =
      draft.basedOn === undefined
        ? undefined
        : draft.basedOn === null
          ? null
          : new Date(draft.basedOn);
    const pane = await this.#repos.panes.saveDraft(
      user.id,
      paneId,
      { html: draft.html, css: draft.css, js: draft.js, manifestText: draft.manifest },
      basedOn,
    );
    // The pane is the user's (#unlocked): no row means its draft changed since `basedOn` (LR-71).
    if (pane === undefined && basedOn !== undefined)
      throw new AppError(
        409,
        'DRAFT_CONFLICT',
        'This pane was changed somewhere else (another tab or an agent) since you opened it.',
      );
    if (pane?.draftUpdatedAt == null) throw notFound();
    return { draftUpdatedAt: pane.draftUpdatedAt.toISOString() };
  }

  /**
   * FR-04.6: validates the stored draft and saves it as the next version, unless it is identical
   * to the latest version (OQ-27), which is then returned with `created: false`.
   */
  async saveVersion(
    user: User,
    paneId: string,
  ): Promise<z.infer<typeof SaveVersionResponseSchema>> {
    const saved = await this.#saveVersion(user, paneId);
    // LR-59: the user saved it in the app, so placements with keys move to it too.
    await this.#repos.instances.followLatest(user.id, paneId);
    return saved;
  }

  async #saveVersion(
    user: User,
    paneId: string,
  ): Promise<z.infer<typeof SaveVersionResponseSchema>> {
    const pane = await this.#unlocked(user, paneId);
    const code = { html: pane.draftHtml, css: pane.draftCss, js: pane.draftJs };
    const manifestText = pane.draftManifest.raw;
    const tooBig = this.#sizeIssues(code, manifestText);
    if (tooBig.length > 0) throw sizeError(tooBig);
    const parsed = parseManifest(manifestText, this.#config.limits.manifestBytes);
    if (!parsed.ok)
      throw new AppError(422, 'VALIDATION_FAILED', 'Fix the problems in manifest.json.', {
        errors: parsed.errors,
      });
    // LR-52: each version is a full copy of the code; an hour's saves per account are capped.
    await enforce(() =>
      this.#limiter.fixedWindow(
        `rl:versions:${user.id}`,
        this.#config.limits.versionsPerHour,
        60 * 60 * 1000,
      ),
    );
    const version = await this.#repos.versions.create(user.id, paneId, {
      ...code,
      ...versionContent(code, parsed.value),
    });
    if (version === undefined) throw notFound();
    return { number: version.number, created: version.created };
  }

  async version(
    user: User,
    paneId: string,
    number: number,
  ): Promise<z.infer<typeof PaneVersionSchema>> {
    await this.#unlocked(user, paneId);
    const v = await this.#repos.versions.get(user.id, paneId, number);
    if (v === undefined) throw notFound();
    return {
      number: v.number,
      html: v.html,
      css: v.css,
      js: v.js,
      manifest: storedManifest(v.manifest),
      createdAt: v.createdAt.toISOString(),
    };
  }

  /**
   * FR-04.4: secrets for the editor preview. Binding a slot needs a draft manifest that parses and
   * declares it; unbinding (null) is always allowed. A secret that isn't the user's → 404.
   */
  async setPreviewBindings(
    user: User,
    paneId: string,
    slots: Slots,
  ): Promise<z.infer<typeof BindingsResponseSchema>> {
    const pane = await this.#unlocked(user, paneId);
    const binding = Object.entries(slots).filter(([, id]) => id !== null);
    if (binding.length > 0) {
      const parsed = parseManifest(pane.draftManifest.raw, this.#config.limits.manifestBytes);
      if (!parsed.ok)
        throw new AppError(422, 'VALIDATION_FAILED', 'Fix manifest.json before setting its keys.', {
          errors: parsed.errors,
        });
      const errors = unknownSlots(
        parsed.value.secrets,
        binding.map(([slot]) => slot),
      );
      if (errors.length > 0)
        throw new AppError(422, 'VALIDATION_FAILED', 'The manifest has no key by that name.', {
          errors,
        });
    }
    if (!(await this.#repos.bindings.setForPreview(user.id, paneId, slots))) throw notFound();
    return { slots: slotMap(await this.#repos.bindings.listForPreview(user.id, paneId)) };
  }

  /** FR-04.8: refused while instances use the pane; the problem lists their canvases. */
  async remove(user: User, paneId: string): Promise<void> {
    const result = await this.#repos.panes.remove(user.id, paneId);
    if (result.deleted) return;
    if (result.reason === 'not_found') throw notFound();
    throw new AppError(409, 'PANE_IN_USE', 'Remove this pane from its canvases first.', {
      canvases: result.canvases.map((c) => ({ id: c.canvasId, name: c.canvasName })),
    });
  }

  /**
   * FR-04.10 (Max): the panes' files as the editor has them, in the order asked for. Secrets,
   * bindings, settings and canvases are never in the file. Another user's pane is 404 (SEC-11).
   * A file too big to import again is refused, so every export can be imported.
   * LR-54 (OQ-114): a Marketplace copy is left out, also when its listing is gone: imported again
   * it would be the user's own pane, no longer a copy, so it could go on links and be listed. The
   * file then has fewer panes than asked for; only copies is 409.
   */
  async exportPanes(user: User, paneIds: readonly string[]): Promise<PanesFile> {
    await this.#requireMax(user);
    const rows = await this.#repos.panes.getMany(user.id, paneIds);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const chosen = paneIds.map((id) => {
      const pane = byId.get(id);
      if (pane === undefined) throw notFound();
      return pane;
    });
    const own = chosen.filter((pane) => pane.listingVersion === null);
    if (own.length === 0)
      throw new AppError(
        409,
        'VALIDATION_FAILED',
        'Panes from the Marketplace can’t be exported. Their seller’s license covers using them here.',
      );
    const file: PanesFile = {
      format: PANE_FILE.format,
      version: PANE_FILE.version,
      exportedAt: new Date().toISOString(),
      panes: own.map((pane) => ({
        name: pane.name,
        gallerySlug: pane.gallerySlug,
        html: pane.draftHtml,
        css: pane.draftCss,
        js: pane.draftJs,
        manifest: pane.draftManifest.raw,
      })),
    };
    if (utf8ByteLength(JSON.stringify(file)) > PANE.maxFileBytes)
      throw new AppError(
        413,
        'VALIDATION_FAILED',
        'Export fewer panes at once: the file is too big.',
      );
    return file;
  }

  /**
   * FR-04.10 (Max): adds every pane in the file, or none. Each is checked like a draft (sizes);
   * a pane whose manifest is valid is also saved as version 1, so it can go on a canvas at once.
   * A Gallery slug is kept only if that Gallery pane exists. The pane limit counts them all.
   */
  async importPanes(
    user: User,
    file: PanesFile,
  ): Promise<z.infer<typeof ImportPanesResponseSchema>> {
    await this.#requireMax(user);
    const errors = file.panes.flatMap((p, i) =>
      this.#sizeIssues(p, p.manifest).map((e) => ({ ...e, path: `panes.${String(i)}` })),
    );
    if (errors.length > 0) throw sizeError(errors);
    const slugs = new Set(galleryIndex().map((g) => g.slug));
    const inputs = file.panes.map((p) => {
      const code = { html: p.html, css: p.css, js: p.js };
      const parsed = parseManifest(p.manifest, this.#config.limits.manifestBytes);
      return {
        name: p.name,
        ...code,
        manifestText: p.manifest,
        // LR-53: a file names a Gallery pane only with that pane's own code; otherwise it would
        // wear "From the Gallery" on anything.
        gallerySlug:
          p.gallerySlug !== null && slugs.has(p.gallerySlug) && isGalleryCode(p.gallerySlug, code)
            ? p.gallerySlug
            : null,
        version: parsed.ok ? versionContent(code, parsed.value) : null,
      };
    });
    const rows = await this.#repos.panes.createMany(user.id, inputs, {
      limit: (await this.#billing.limits(user)).limits.panesPerUser,
    });
    return {
      panes: rows.map((r) => ({
        id: r.id,
        name: r.name,
        versioned: r.latestVersionNumber !== null,
      })),
    };
  }

  /**
   * FR-14.4: what Save version would say about these files (sizes and manifest), without saving
   * anything. `errors` point at the file and field, as the editor shows them.
   */
  checkCode(files: Draft): { ok: boolean; errors: unknown[] } {
    const sizes = this.#sizeIssues(files, files.manifest);
    const parsed = parseManifest(files.manifest, this.#config.limits.manifestBytes);
    const errors: unknown[] = [...sizes, ...(parsed.ok ? [] : parsed.errors)];
    return { ok: errors.length === 0, errors };
  }

  /** FR-14.4: a pane with its code, saved as version 1 in one step; nothing is kept if it's invalid. */
  async createWithCode(user: User, name: string, files: Draft): Promise<PaneDetail> {
    const { limits } = await this.#billing.limits(user);
    const check = this.checkCode(files);
    const parsed = parseManifest(files.manifest, this.#config.limits.manifestBytes);
    if (!check.ok || !parsed.ok)
      throw new AppError(422, 'VALIDATION_FAILED', 'Fix the problems in the pane first.', {
        errors: check.errors as FieldError[],
      });
    const code = { html: files.html, css: files.css, js: files.js };
    const [pane] = await this.#repos.panes.createMany(
      user.id,
      [
        {
          name,
          ...code,
          manifestText: files.manifest,
          gallerySlug: null,
          version: versionContent(code, parsed.value),
        },
      ],
      { limit: limits.panesPerUser },
    );
    if (pane === undefined) throw new Error('createMany returned nothing');
    return this.#detail(user, pane);
  }

  /** LR-64: where a pane someone else wrote may change things (empty: it only reads). */
  async writeHosts(user: User, paneId: string): Promise<z.infer<typeof WriteHostsSchema>> {
    const pane = await this.#repos.panes.get(user.id, paneId);
    if (pane === undefined) throw notFound();
    return { applies: picturesFor(pane) === 'declared', hosts: pane.writeHosts };
  }

  /**
   * LR-64: the user lets a pane someone else wrote change things at these hosts. Each must be in
   * the network list of the pane's latest version, which is what the hosts were shown from.
   */
  async setWriteHosts(
    user: User,
    paneId: string,
    hosts: readonly string[],
  ): Promise<z.infer<typeof WriteHostsSchema>> {
    const pane = await this.#repos.panes.get(user.id, paneId);
    if (pane === undefined) throw notFound();
    const latest = await this.#repos.versions.latest(user.id, paneId);
    const network = latest === undefined ? [] : storedManifest(latest.manifest).network;
    const unknown = hosts.filter((h) => !network.includes(h));
    if (unknown.length > 0)
      throw new AppError(422, 'VALIDATION_FAILED', 'Only hosts the pane calls can be chosen.', {
        errors: unknown.map(() => ({ path: 'hosts', message: 'not in the pane’s network list' })),
      });
    const unique = [...new Set(hosts)].sort();
    await this.#repos.panes.setWriteHosts(user.id, paneId, unique);
    return { applies: picturesFor(pane) === 'declared', hosts: unique };
  }

  /** LR-51: keeps a held Marketplace copy (404 when the pane isn't one of theirs, or not held). */
  async keep(user: User, paneId: string): Promise<void> {
    if (!(await keepCopy(this.#db, user.id, paneId))) throw notFound();
  }

  /**
   * FR-14.4: new code for a pane, checked first so an invalid change leaves the pane as it was,
   * then saved as the draft and the next version. Instances without keys follow it (FR-04.7);
   * those with keys wait for the user (LR-59).
   */
  async updateCode(
    user: User,
    paneId: string,
    files: Draft,
    name?: string,
  ): Promise<z.infer<typeof SaveVersionResponseSchema>> {
    await this.#unlocked(user, paneId);
    const check = this.checkCode(files);
    if (!check.ok)
      throw new AppError(422, 'VALIDATION_FAILED', 'Fix the problems in the pane first.', {
        errors: check.errors as FieldError[],
      });
    await this.saveDraft(user, paneId, files);
    // LR-59 (OQ-114): placements with keys stay on the version the keys were connected to until
    // the user accepts this one in the app, where they see what it adds; the editor preview's
    // keys are disconnected, so this code never runs with them unseen.
    const saved = await this.#saveVersion(user, paneId);
    await this.#repos.panes.clearPreviewBindings(user.id, paneId);
    // LR-62 (SEC-32): code an agent wrote is someone else's code, as a file's is.
    await this.#repos.panes.markImported(user.id, paneId);
    if (name !== undefined) await this.rename(user, paneId, name);
    return saved;
  }

  async #requireMax(user: User): Promise<void> {
    if (!hasMaxFeatures(await this.#billing.plan(user)))
      throw new AppError(403, 'FORBIDDEN', 'Exporting and importing panes is on the Max plan.');
  }

  async #pane(user: User, paneId: string): Promise<Pane> {
    const pane = await this.#repos.panes.get(user.id, paneId);
    if (pane === undefined) throw notFound();
    return pane;
  }

  /** The pane, if the user may see and change its code (FR-13.5); 403 for a locked Gallery copy. */
  async #unlocked(user: User, paneId: string): Promise<Pane> {
    const pane = await this.#pane(user, paneId);
    const plan = await this.#billing.plan(user);
    if (isLocked(pane, plan))
      throw new AppError(
        403,
        'FORBIDDEN',
        'This pane is from the Gallery. Its code opens on the Max plan.',
      );
    return pane;
  }

  async #detail(user: User, pane: Pane): Promise<PaneDetail> {
    const [versions, usages, preview, plan, copies] = await Promise.all([
      this.#repos.versions.list(user.id, pane.id),
      this.#repos.panes.usages(user.id, pane.id),
      this.#repos.bindings.listForPreview(user.id, pane.id),
      this.#billing.plan(user),
      copyListings(this.#db, pane.listingId === null ? [] : [pane.listingId]),
    ]);
    const locked = isLocked(pane, plan);
    return {
      id: pane.id,
      name: pane.name,
      gallerySlug: pane.gallerySlug,
      locked,
      draft: locked
        ? null
        : {
            html: pane.draftHtml,
            css: pane.draftCss,
            js: pane.draftJs,
            manifest: pane.draftManifest.raw,
          },
      draftUpdatedAt: pane.draftUpdatedAt?.toISOString() ?? null,
      versions: versions.map((v) => ({
        number: v.number,
        createdAt: v.createdAt.toISOString(),
        sizeBytes: v.sizeBytes,
      })),
      usages,
      previewBindings: slotMap(preview),
      listing: copyOf(pane.listingId, pane.listingVersion, copies),
    };
  }

  /** FR-04.9: html + css + js and manifest.json, in UTF-8 bytes (OQ-41). */
  #sizeIssues(code: { html: string; css: string; js: string }, manifestText: string) {
    const { codeBytesPerVersion, manifestBytes } = this.#config.limits;
    const issues: FieldError[] = checkCodeSize(code, codeBytesPerVersion);
    if (utf8ByteLength(manifestText) > manifestBytes)
      issues.push({
        file: 'manifest.json',
        path: '',
        message: `manifest.json must be at most ${String(manifestBytes)} bytes`,
      });
    return issues;
  }
}

/**
 * FR-13.5: a copy of a Gallery pane runs on the user's canvases, but its code stays closed in the
 * app (the editor's routes refuse it) unless the user is on Max (FR-12.6, OQ-87). A Max user who
 * leaves Max finds their copies, with any changes, locked again. A pane the user wrote is theirs
 * to change on every plan, Free included (OQ-136).
 */
export function isLocked(pane: { gallerySlug: string | null }, plan: Plan): boolean {
  return pane.gallerySlug !== null && !hasMaxFeatures(plan);
}

/** What a saved version stores besides its code: the manifest, its hash and size (FR-04.6). */
export function versionContent(
  code: { html: string; css: string; js: string },
  manifest: Manifest,
) {
  const canonical = canonicalJson(manifest);
  return {
    manifest,
    contentHash: sha256Hex(canonicalJson({ ...code, manifest })),
    sizeBytes:
      utf8ByteLength(code.html) +
      utf8ByteLength(code.css) +
      utf8ByteLength(code.js) +
      utf8ByteLength(canonical),
  };
}

function sizeError(errors: FieldError[]): AppError {
  return new AppError(413, 'VALIDATION_FAILED', 'The pane is too large.', { errors });
}

/** Slots that a manifest doesn't declare (own keys only). */
export function unknownSlots(
  declared: Readonly<Record<string, unknown>>,
  slots: readonly string[],
) {
  return slots
    .filter((slot) => !Object.hasOwn(declared, slot))
    .map((slot) => ({ path: `slots.${slot}`, message: 'not a key the manifest names' }));
}

/** Whether `code` is exactly the Gallery pane `slug`'s code (LR-53). */
function isGalleryCode(slug: string, code: { html: string; css: string; js: string }): boolean {
  const own = readGalleryCode(slug);
  return own.html === code.html && own.css === code.css && own.js === code.js;
}
