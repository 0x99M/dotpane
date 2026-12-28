// Which state a placed pane is in (UI-BASIC §3.2, FR-05.4, FR-06.4), checked in this order:
// no saved version → loading → load error → needs binding → stopped → running.
import type { Manifest } from '@dotpane/shared';

export type PaneState =
  | { kind: 'no-version' }
  | { kind: 'loading' }
  | { kind: 'load-error'; message: string }
  | { kind: 'needs-binding'; slots: string[] }
  | { kind: 'stopped'; message: string }
  | { kind: 'running' };

/** Required secret slots of the manifest that have no binding, sorted. */
export function missingSlots(
  manifest: Pick<Manifest, 'secrets'>,
  bindings: Readonly<Record<string, string>>,
): string[] {
  return Object.entries(manifest.secrets)
    .filter(([slot, def]) => def.required && !Object.hasOwn(bindings, slot))
    .map(([slot]) => slot)
    .sort();
}

export interface PaneStateInput {
  versionNumber: number | null;
  manifest: Pick<Manifest, 'secrets'> | undefined;
  loadError: string | undefined;
  bindings: Readonly<Record<string, string>>;
  stopped: string | undefined;
}

export function paneState(input: PaneStateInput): PaneState {
  if (input.versionNumber === null) return { kind: 'no-version' };
  if (input.loadError !== undefined) return { kind: 'load-error', message: input.loadError };
  if (input.manifest === undefined) return { kind: 'loading' };
  const slots = missingSlots(input.manifest, input.bindings);
  if (slots.length > 0) return { kind: 'needs-binding', slots };
  if (input.stopped !== undefined) return { kind: 'stopped', message: input.stopped };
  return { kind: 'running' };
}
