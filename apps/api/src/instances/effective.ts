// The version an instance runs (FR-04.7): its pinned version if set, else the pane's latest.
// Shared by the runtime payload and the proxy, which must agree on the manifest.
import type { PaneVersion, Repositories } from '@dotpane/db';
import type { Manifest } from '@dotpane/shared';

import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import { storedManifest } from '../panes/manifest.ts';

export async function effectiveVersion(repos: Repositories, userId: string, instanceId: string) {
  const row = await repos.instances.get(userId, instanceId);
  if (row === undefined) throw notFound();
  const pinned = row.instance.pinnedVersionNumber;
  const version: PaneVersion | undefined =
    pinned === null
      ? await repos.versions.latest(userId, row.pane.id)
      : await repos.versions.get(userId, row.pane.id, pinned);
  if (version === undefined) throw notFound();
  const manifest: Manifest = storedManifest(version.manifest);
  return { row, version, manifest };
}

/** LR-51: a copy of a listing Dotpane removed doesn't run until its buyer keeps it. */
export const paneHeld = () =>
  new AppError(
    409,
    'PANE_HELD',
    'Dotpane removed this pane from the Marketplace. It is stopped until you choose to keep it.',
  );
