// What a viewer of a shared canvas gets (FR-17.2, FR-20.4, SEC-29, SEC-31): the layout, pane
// names and placements, never the owner, secret ids, bindings or storage. Used by read-only links
// and by shares with people.
import type { Repositories } from '@dotpane/db';
import { isMarketplaceCopy, type Manifest, type SharedCanvasSchema } from '@dotpane/shared';
import type * as z from 'zod';

import { notFound } from '../http/params.ts';
import { storedManifest } from '../panes/manifest.ts';

export async function sharedCanvas(
  repos: Repositories,
  ownerId: string,
  canvasId: string,
  blur: boolean,
): Promise<z.infer<typeof SharedCanvasSchema>> {
  const canvas = await repos.canvases.get(ownerId, canvasId);
  if (canvas === undefined) throw notFound();
  const rows = await repos.instances.listByCanvas(ownerId, canvasId);
  return {
    name: canvas.name,
    kind: canvas.kind,
    columns: canvas.columns,
    cellHeight: canvas.cellHeight,
    sections: canvas.kind === 'board' ? canvas.sections : [],
    blur,
    instances: rows.map((r) => ({
      id: r.instance.id,
      paneName: r.paneName,
      versionNumber: r.instance.pinnedVersionNumber ?? r.latestVersionNumber,
      x: r.instance.x,
      y: r.instance.y,
      w: r.instance.w,
      h: r.instance.h,
      // A Marketplace copy is never shown to anyone but its buyer (SEC-26, FR-17.4), also when
      // its listing is gone.
      shown: !isMarketplaceCopy(r),
    })),
  };
}

/** What the shown panes of a canvas need, from the versions they run (FR-20.5, FR-20.6). */
export interface CanvasNeeds {
  /** Every host a shown pane's frame or the proxy can reach for it (manifest `network`). */
  hosts: string[];
  /** Each secret slot: the hosts its secret may go to and the panes that use it. */
  slots: Map<string, { hosts: Set<string>; panes: Set<string> }>;
  manifests: Map<string, Manifest>;
}

export async function canvasNeeds(
  repos: Repositories,
  ownerId: string,
  canvasId: string,
  canvas: z.infer<typeof SharedCanvasSchema>,
): Promise<CanvasNeeds> {
  const hosts = new Set<string>();
  const slots = new Map<string, { hosts: Set<string>; panes: Set<string> }>();
  const manifests = new Map<string, Manifest>();
  // LR-69: every shown pane's manifest in one query, not one query (with its code) per pane.
  const stored = new Map(
    (await repos.instances.manifestsByCanvas(ownerId, canvasId)).map((r) => [
      r.instanceId,
      r.manifest,
    ]),
  );
  for (const instance of canvas.instances) {
    if (!instance.shown || instance.versionNumber === null) continue;
    const raw = stored.get(instance.id);
    if (raw === undefined) throw notFound();
    const manifest = storedManifest(raw);
    manifests.set(instance.id, manifest);
    for (const host of manifest.network) hosts.add(host);
    for (const [slot, declared] of Object.entries(manifest.secrets)) {
      const entry = slots.get(slot) ?? { hosts: new Set<string>(), panes: new Set<string>() };
      for (const host of declared.hosts) entry.hosts.add(host);
      entry.panes.add(instance.paneName);
      slots.set(slot, entry);
    }
  }
  return { hosts: [...hosts].sort(), slots, manifests };
}
