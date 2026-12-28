// OQ-164: two lanes for a release. The full one runs every gate (G1–G7, G9). The quick one
// (`deploy:prod -- --quick`) runs G1–G4, G6 in Chromium alone and G9, and is refused when the
// release changes anything below, or when the last full release is more than a week old, so
// Firefox, WebKit, KMS and the load test still run at least weekly.

/**
 * What only a full release may change, as path prefixes (or patterns): the proxy, egress, crypto,
 * auth, sandbox and CSP (CLAUDE.md rule 2), the data and its migrations, money, the public wall's
 * sandbox (SEC-35), dependencies, images and the release's own tooling.
 */
export const FULL_ONLY: readonly (string | RegExp)[] = [
  'apps/egress/',
  'apps/usercontent/',
  'apps/jobs/',
  'packages/crypto/',
  'packages/net-guard/',
  'packages/sdk/',
  'packages/frame-host/',
  'packages/db/',
  'apps/api/src/app.ts',
  'apps/api/src/main.ts',
  'apps/api/src/tokens.ts',
  'apps/api/src/auth/',
  'apps/api/src/billing/',
  'apps/api/src/config/',
  'apps/api/src/desk/',
  'apps/api/src/egress/',
  'apps/api/src/http/',
  'apps/api/src/market/',
  'apps/api/src/mcp/',
  'apps/api/src/proxy/',
  'apps/api/src/ratelimit/',
  'apps/api/src/secrets/',
  'apps/api/src/shares/',
  'apps/api/src/storage/',
  'apps/api/src/wall/',
  'apps/web/next.config',
  'apps/web/src/proxy.ts',
  'apps/web/src/security/',
  'apps/web/src/server/',
  'apps/web/src/features/wall/',
  'packages/shared/src/canonical-json.ts',
  'packages/shared/src/desk.ts',
  'packages/shared/src/egress.ts',
  'packages/shared/src/frame-protocol.ts',
  'packages/shared/src/hosts.ts',
  'packages/shared/src/limits.ts',
  'packages/shared/src/manifest/',
  'packages/shared/src/secrets.ts',
  'docker-compose.yml',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  /(^|\/)package\.json$/u,
  /(^|\/)Dockerfile[^/]*$/u,
  'scripts/deploy-prod.ts',
  'scripts/lib/deploy',
  'scripts/lib/preflight',
  'scripts/lib/railway',
  'scripts/lib/release-lane',
  'scripts/lib/runtime-handover',
  'tests/load/',
  'tests/smoke/',
];

/** The changed files only a full release may ship. */
export function fullOnlyChanges(files: readonly string[]): string[] {
  return files.filter((f) =>
    FULL_ONLY.some((p) => (typeof p === 'string' ? f.startsWith(p) : p.test(f))),
  );
}

/** A full release must have gone out this recently for a quick one to be allowed. */
export const FULL_RELEASE_MAX_AGE_DAYS = 7;

/** The tag a release gets: `release-<date>-<commit>`, with `-quick` for the quick lane. */
export function releaseTag(date: Date, commit: string, quick: boolean): string {
  return `release-${date.toISOString().slice(0, 10)}-${commit.slice(0, 12)}${quick ? '-quick' : ''}`;
}

/** The newest full release among `release-*` tags (name and creation date), if any. */
export function lastFullRelease(
  tags: readonly { name: string; at: Date }[],
): { name: string; at: Date } | undefined {
  return tags
    .filter((t) => t.name.startsWith('release-') && !t.name.endsWith('-quick'))
    .reduce<{ name: string; at: Date } | undefined>(
      (newest, t) => (newest === undefined || t.at > newest.at ? t : newest),
      undefined,
    );
}

/** Why a quick release isn't allowed now, or undefined when it is. */
export function quickRefusal(state: {
  changed: readonly string[];
  lastFull: { name: string; at: Date } | undefined;
  now: Date;
}): string | undefined {
  const { changed, lastFull, now } = state;
  if (lastFull === undefined) return 'there is no full release yet: run the full release';
  const days = (now.getTime() - lastFull.at.getTime()) / 86_400_000;
  if (days > FULL_RELEASE_MAX_AGE_DAYS)
    return (
      `the last full release (${lastFull.name}) is ${String(Math.floor(days))} days old, over ` +
      `${String(FULL_RELEASE_MAX_AGE_DAYS)}: run the full release`
    );
  const full = fullOnlyChanges(changed);
  if (full.length > 0) {
    const shown = full.slice(0, 8).join(', ');
    const more = full.length > 8 ? ` and ${String(full.length - 8)} more` : '';
    return `this release changes what only a full release may ship: ${shown}${more}. Run the full release`;
  }
  return undefined;
}
