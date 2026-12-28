// The runtime production served before this build (OQ-106). web names its runtime build at build
// time, and a deploy switches usercontent over minutes before web, while tabs opened earlier keep
// the old web app for as long as they stay open. So usercontent also serves the one build before
// it, kept in apps/usercontent/previous-runtime/ by `pnpm runtime:keep-live`. Its id is recomputed
// from the two files, never taken from a name, so a path still names exactly its contents.
import { existsSync, readFileSync } from 'node:fs';

import { runtimeBuildId } from '@dotpane/sdk';

export interface PreviousRuntime {
  buildId: string;
  frameHtml: string;
  sdkJs: string;
  /** The header rules it was served under (LR-55): it keeps being served under them. */
  rules: number;
}

export const PREVIOUS_RUNTIME_DIR = new URL('../previous-runtime/', import.meta.url);

/** The kept runtime, or undefined if none is kept (both files are needed). */
export function readPreviousRuntime(dir: URL = PREVIOUS_RUNTIME_DIR): PreviousRuntime | undefined {
  const frame = new URL('frame.html', dir);
  const sdk = new URL('sdk.js', dir);
  if (!existsSync(frame) || !existsSync(sdk)) return undefined;
  const frameHtml = readFileSync(frame, 'utf8');
  const sdkJs = readFileSync(sdk, 'utf8');
  // LR-55: the header rules it was served under are part of its id; without the file, 1.
  const rulesFile = new URL('header-rules', dir);
  const n = existsSync(rulesFile) ? Number(readFileSync(rulesFile, 'utf8').trim()) : 1;
  const rules = Number.isInteger(n) && n >= 1 ? n : 1;
  return { buildId: runtimeBuildId(frameHtml, sdkJs, rules), frameHtml, sdkJs, rules };
}
