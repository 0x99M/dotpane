// Handing the pane runtime over between releases (OQ-106). web names its runtime build at build
// time, and a deploy switches usercontent over minutes before web, while tabs opened earlier keep
// the old web app until they reload. So usercontent also serves the build production web names
// now, kept in apps/usercontent/previous-runtime/ (`pnpm runtime:keep-live`), and the deploy
// refuses to switch the runtime unless that is the build it keeps.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

export const KEPT_RUNTIME_DIR = 'apps/usercontent/previous-runtime';

/** A page of the app that names the runtime without signing in: a read-only link's (FR-17). */
export const LIVE_RUNTIME_PROBE = `/v/${'0'.repeat(54)}`;

/** The current header rules' version (LR-55), as in packages/shared. */
export { RUNTIME_HEADER_RULES } from '../../packages/shared/src/constants.ts';
import { RUNTIME_HEADER_RULES } from '../../packages/shared/src/constants.ts';

/** The file in a kept runtime's folder that names the header rules it was served under. */
export const KEPT_RULES_FILE = 'header-rules';

/**
 * The same id as @dotpane/sdk's runtimeBuildId: SHA-256 over both files and, from version 2, the
 * header rules (LR-55), 16 hex digits.
 */
export const runtimeId = (
  frameHtml: string,
  sdkJs: string,
  rules: number = RUNTIME_HEADER_RULES,
): string =>
  createHash('sha256')
    .update(
      rules <= 1
        ? `${frameHtml}\n${sdkJs}`
        : `${frameHtml}\n${sdkJs}\nheader-rules:${String(rules)}`,
    )
    .digest('hex')
    .slice(0, 16);

/** The header rules a kept runtime was served under: its file, or 1 (before LR-55). */
export function keptRules(dir: string = KEPT_RUNTIME_DIR): number {
  const file = `${dir}/${KEPT_RULES_FILE}`;
  if (!existsSync(file)) return 1;
  const n = Number(readFileSync(file, 'utf8').trim());
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

/** The runtime frame.html a page of the app names, if it names exactly one. */
export function namedRuntime(html: string): { url: URL; id: string } | undefined {
  const found = new Set(
    html.match(/https:\/\/[a-z0-9.-]+(?::\d+)?\/runtime\/v1\/[0-9a-f]{16}\/frame\.html/gu) ?? [],
  );
  if (found.size !== 1) return undefined;
  const url = new URL([...found][0] ?? '');
  const id = /\/runtime\/v1\/([0-9a-f]{16})\//u.exec(url.pathname)?.[1];
  return id === undefined ? undefined : { url, id };
}

/** The id of the runtime kept in `dir`, or undefined if none is kept. */
export function keptRuntimeId(dir: string = KEPT_RUNTIME_DIR): string | undefined {
  const frame = `${dir}/frame.html`;
  const sdk = `${dir}/sdk.js`;
  if (!existsSync(frame) || !existsSync(sdk)) return undefined;
  return runtimeId(readFileSync(frame, 'utf8'), readFileSync(sdk, 'utf8'), keptRules(dir));
}

/**
 * Why this deploy would break panes for web from before it, or undefined if it wouldn't: the
 * runtime doesn't change, or usercontent keeps the one live web names.
 */
export function handoverProblem(state: {
  live: string | undefined;
  next: string;
  kept: string | undefined;
}): string | undefined {
  const { live, next, kept } = state;
  if (live === undefined)
    return `could not read which runtime production web uses (${LIVE_RUNTIME_PROBE}); if that is expected, pass --drop-old-runtime`;
  if (live === next || kept === live) return undefined;
  return (
    `this deploy changes the pane runtime (${live} → ${next}), but usercontent keeps ` +
    `${kept ?? 'no earlier build'}: panes would fail for web from before the deploy until it reloads. ` +
    'Run `pnpm runtime:keep-live`, commit apps/usercontent/previous-runtime and push, then deploy; ' +
    'or pass --drop-old-runtime when the old runtime must stop at once (a security fix in the SDK).'
  );
}
