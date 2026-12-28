// The record `pnpm verify` leaves when it passes on a clean checkout, so `pnpm deploy:prod` doesn't
// run G1–G4 a second time on the same commit (RAILWAY-SETUP.md §8). It lives in the repository's
// shared git directory, so a verify in any worktree counts for main once main is that commit.
// It holds for one commit, one Node version and MAX_AGE_MS: a later run of `pnpm audit` or
// gitleaks can find what an older one could not, so an old record is ignored.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface VerifyStamp {
  commit: string;
  node: string;
  /** ISO time verify passed. */
  at: string;
}

export const MAX_AGE_MS = 24 * 60 * 60_000;

const COMMIT = /^[0-9a-f]{40}$/;

/**
 * LR-09: deploy:prod's later gates leave the same kind of record, one file each (`<commit>.G5`
 * and so on), so a deploy that failed after them doesn't run them again on the same commit.
 */
export type Gate = 'G5' | 'G6' | 'G7';

export function stampFile(gitCommonDir: string, commit: string, gate?: Gate): string {
  if (!COMMIT.test(commit)) throw new Error(`not a commit id: ${commit}`);
  return join(
    gitCommonDir,
    'dotpane-verify',
    `${commit}${gate === undefined ? '' : `.${gate}`}.json`,
  );
}

export function writeStamp(gitCommonDir: string, stamp: VerifyStamp, gate?: Gate): void {
  const file = stampFile(gitCommonDir, stamp.commit, gate);
  mkdirSync(join(gitCommonDir, 'dotpane-verify'), { recursive: true });
  writeFileSync(file, `${JSON.stringify(stamp)}\n`, { mode: 0o600 });
}

/** The stamp for `commit` when verify passed on it under this Node within MAX_AGE_MS; else null. */
export function readStamp(
  gitCommonDir: string,
  commit: string,
  node: string,
  now: Date,
  gate?: Gate,
): VerifyStamp | null {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(stampFile(gitCommonDir, commit, gate), 'utf8'));
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const s = raw as Record<string, unknown>;
  if (s['commit'] !== commit || s['node'] !== node || typeof s['at'] !== 'string') return null;
  const at = Date.parse(s['at']);
  const age = now.getTime() - at;
  if (Number.isNaN(at) || age < 0 || age > MAX_AGE_MS) return null;
  return { commit, node, at: s['at'] };
}
