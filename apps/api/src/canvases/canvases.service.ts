// Canvases and their layout (FR-02, FR-03, TDD §5.2, OQ-28, OQ-31, OQ-32).
import type { Canvas, Repositories, User } from '@dotpane/db';
import {
  type CanvasDetailSchema,
  type CanvasSummarySchema,
  type CanvasView,
  type CreateCanvasRequestSchema,
  MANIFEST,
  type PutCanvasViewRequestSchema,
  type PutLayoutRequestSchema,
  type PutLayoutResponseSchema,
  type Section,
  type UpdateCanvasRequestSchema,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type * as z from 'zod';

import { BillingService } from '../billing/billing.service.ts';
import { notFound } from '../http/params.ts';
import { AppError, type FieldError } from '../http/problem.ts';
import { instanceSummary } from '../instances/instances.service.ts';
import { checkLayout, paneSizeOf } from '../layout/validate.ts';
import { storedManifest } from '../panes/manifest.ts';
import { REPOS } from '../tokens.ts';

type CanvasSummary = z.infer<typeof CanvasSummarySchema>;

/** Bounds for an instance whose pane has no version (never created through the api, OQ-29). */
const WIDEST = { min: [1, 1], max: [MANIFEST.maxWidth, MANIFEST.maxHeight] } as const;

function summary(canvas: Canvas, instanceCount: number): CanvasSummary {
  return {
    id: canvas.id,
    name: canvas.name,
    kind: canvas.kind,
    columns: canvas.columns,
    cellHeight: canvas.cellHeight,
    position: canvas.position,
    instanceCount,
    layoutVersion: canvas.layoutVersion,
  };
}

/** FR-03.10: sections exist only on a board, and each id once. */
function sectionErrors(sections: readonly Section[], board: boolean): FieldError[] {
  if (!board && sections.length > 0)
    return [{ path: 'sections', message: 'only a board has sections' }];
  const seen = new Set<string>();
  const errors: FieldError[] = [];
  sections.forEach((s, n) => {
    if (seen.has(s.id)) errors.push({ path: `sections.${String(n)}`, message: 'listed twice' });
    seen.add(s.id);
  });
  return errors;
}

/**
 * FR-23.2, FR-23.3: a canvas's view settings, for its owner and for whoever it is shared with
 * (`ownerId` is always the canvas's owner; the caller has checked that the asker may see it).
 */
export async function canvasView(
  repos: Repositories,
  ownerId: string,
  canvasId: string,
): Promise<CanvasView> {
  const view = await repos.canvases.view(ownerId, canvasId);
  if (view === undefined) throw notFound();
  return { extended: { opens: view.opens, off: view.off } };
}

const layoutConflict = () =>
  new AppError(409, 'LAYOUT_CONFLICT', 'The layout changed elsewhere. Reload the canvas.');

@Injectable()
export class CanvasesService {
  readonly #repos: Repositories;
  readonly #billing: BillingService;

  constructor(@Inject(REPOS) repos: Repositories, @Inject(BillingService) billing: BillingService) {
    this.#billing = billing;
    this.#repos = repos;
  }

  /** FR-02.3: ordered by position, with instance counts. */
  list(user: User): Promise<CanvasSummary[]> {
    return this.#repos.canvases.list(user.id);
  }

  async create(
    user: User,
    body: z.infer<typeof CreateCanvasRequestSchema>,
  ): Promise<CanvasSummary> {
    const canvas = await this.#repos.canvases.create(user.id, body, {
      limit: (await this.#billing.limits(user)).limits.canvasesPerUser,
    });
    return summary(canvas, 0);
  }

  /** Canvas and instances, no code. Opening a canvas makes it the last one (OQ-31). */
  async detail(user: User, canvasId: string): Promise<z.infer<typeof CanvasDetailSchema>> {
    const canvas = await this.#repos.canvases.get(user.id, canvasId);
    if (canvas === undefined) throw notFound();
    const [rows, bindings] = await Promise.all([
      this.#repos.instances.listByCanvas(user.id, canvasId),
      this.#repos.bindings.listForCanvas(user.id, canvasId),
      this.#repos.users.setLastCanvas(user.id, canvasId),
    ]);
    const byInstance = new Map<string, Record<string, string>>();
    for (const b of bindings)
      byInstance.set(b.instanceId, { ...byInstance.get(b.instanceId), [b.slot]: b.secretId });
    return {
      ...summary(canvas, rows.length),
      sections: canvas.kind === 'board' ? canvas.sections : [],
      instances: rows.map((r) =>
        instanceSummary(
          r.instance,
          { name: r.paneName, latestVersionNumber: r.latestVersionNumber },
          byInstance.get(r.instance.id) ?? {},
        ),
      ),
    };
  }

  /** FR-23.2, FR-23.3: how extended views open on this canvas, and where they are switched off. */
  view(user: User, canvasId: string): Promise<CanvasView> {
    return canvasView(this.#repos, user.id, canvasId);
  }

  async setView(
    user: User,
    canvasId: string,
    body: z.infer<typeof PutCanvasViewRequestSchema>,
  ): Promise<CanvasView> {
    if (!(await this.#repos.canvases.setView(user.id, canvasId, body))) throw notFound();
    return canvasView(this.#repos, user.id, canvasId);
  }

  /** A columns change that would push an instance off the grid is LAYOUT_INVALID (FR-02.2). */
  async update(
    user: User,
    canvasId: string,
    patch: z.infer<typeof UpdateCanvasRequestSchema>,
  ): Promise<CanvasSummary> {
    const canvas = await this.#repos.canvases.update(user.id, canvasId, patch);
    if (canvas === undefined) throw notFound();
    return summary(canvas, await this.#repos.instances.countOnCanvas(user.id, canvasId));
  }

  async remove(user: User, canvasId: string): Promise<void> {
    if (!(await this.#repos.canvases.remove(user.id, canvasId))) throw notFound();
  }

  /**
   * FR-03.3/03.4, OQ-28. Validated against the state at `layoutVersion`; the repository applies
   * it only if that is still the version (row lock), so the check and the write see the same
   * layout. Any failure changes nothing.
   */
  async putLayout(
    user: User,
    canvasId: string,
    body: z.infer<typeof PutLayoutRequestSchema>,
  ): Promise<z.infer<typeof PutLayoutResponseSchema>> {
    const canvas = await this.#repos.canvases.get(user.id, canvasId);
    if (canvas === undefined) throw notFound();
    if (canvas.layoutVersion !== body.layoutVersion) throw layoutConflict();
    const rows = await this.#repos.instances.listByCanvas(user.id, canvasId);
    const current = rows.map((r) => ({
      id: r.instance.id,
      x: r.instance.x,
      y: r.instance.y,
      w: r.instance.w,
      h: r.instance.h,
      bounds: r.manifest === null ? WIDEST : paneSizeOf(storedManifest(r.manifest)),
    }));
    const board = canvas.kind === 'board';
    if (body.sections !== undefined) {
      const errors = sectionErrors(body.sections, board);
      if (errors.length > 0)
        throw new AppError(409, 'LAYOUT_INVALID', 'Sections are for boards, each listed once.', {
          errors,
        });
    }
    const check = checkLayout(current, body.items, board ? null : canvas.columns);
    if (!check.ok) {
      if (check.code === 'LAYOUT_CONFLICT')
        throw new AppError(409, 'LAYOUT_CONFLICT', check.detail);
      throw new AppError(409, 'LAYOUT_INVALID', 'Panes must fit the grid without overlapping.', {
        errors: check.errors,
      });
    }
    const result = await this.#repos.instances.applyLayout(
      user.id,
      canvasId,
      body.layoutVersion,
      body.items,
      body.sections,
    );
    if (result.status === 'not_found') throw notFound();
    if (result.status !== 'ok') throw layoutConflict();
    return { layoutVersion: result.layoutVersion };
  }
}
