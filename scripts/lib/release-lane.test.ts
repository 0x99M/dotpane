// TEST-PLAN §5.4, OQ-164: which release may take the quick lane.
import { describe, expect, it } from 'vitest';

import {
  FULL_RELEASE_MAX_AGE_DAYS,
  fullOnlyChanges,
  lastFullRelease,
  quickRefusal,
  releaseTag,
} from './release-lane.ts';

const now = new Date('2026-12-10T12:00:00.000Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
const full = { name: 'release-2026-12-08-fa284756a1c8', at: daysAgo(2) };

describe('release lanes (OQ-164)', () => {
  it('keeps the proxy, egress, crypto, auth, sandbox, CSP, data, money, dependencies and the release tooling for a full release', () => {
    const fullOnly = [
      'apps/egress/src/fetch/agent.ts',
      'apps/usercontent/src/app.ts',
      'apps/jobs/src/cleanup.ts',
      'packages/crypto/src/envelope.ts',
      'packages/net-guard/src/ip.ts',
      'packages/sdk/src/runtime/frame.ts',
      'packages/frame-host/src/rpc.ts',
      'packages/db/migrations/0042_x.sql',
      'packages/db/src/repositories/auth.ts',
      'apps/api/src/proxy/proxy.service.ts',
      'apps/api/src/auth/session/session.service.ts',
      'apps/api/src/secrets/secrets.service.ts',
      'apps/api/src/billing/billing.service.ts',
      'apps/api/src/wall/wall.service.ts',
      'apps/api/src/app.ts',
      'apps/web/src/security/headers.ts',
      'apps/web/src/server/proxy-handler.ts',
      'apps/web/src/proxy.ts',
      'apps/web/next.config.ts',
      'apps/web/src/features/wall/WallPage.tsx',
      'packages/shared/src/frame-protocol.ts',
      'packages/shared/src/manifest/schema.ts',
      'packages/shared/src/limits.ts',
      'pnpm-lock.yaml',
      'package.json',
      'apps/web/package.json',
      'apps/api/Dockerfile',
      'docker-compose.yml',
      'scripts/deploy-prod.ts',
      'scripts/lib/deploy-plan.ts',
      'scripts/lib/release-lane.ts',
      'tests/load/proxy.js',
      'tests/smoke/smoke.spec.ts',
    ];
    expect(fullOnlyChanges(fullOnly)).toEqual(fullOnly);
    const quickOk = [
      'packages/gallery/panes/month-calendar/style.css',
      'apps/web/src/features/panes/PaneFiles.tsx',
      'apps/web/src/styles/tokens.css',
      'apps/api/src/cli/plan-cli.ts',
      'apps/api/src/gallery/gallery.service.ts',
      'packages/shared/src/wall.ts',
      'apps/site/src/content/blog/cors-error-fetch.md',
      'docs/TDD.md',
      'tests/e2e/specs/a11y.spec.ts',
    ];
    expect(fullOnlyChanges(quickOk)).toEqual([]);
  });

  it('allows a quick release only within a week of a full one, and never for what only a full release may ship', () => {
    expect(quickRefusal({ changed: ['docs/TDD.md'], lastFull: full, now })).toBeUndefined();
    expect(quickRefusal({ changed: [], lastFull: undefined, now })).toContain('no full release');
    const old = {
      name: 'release-2026-12-01-aaaaaaaaaaaa',
      at: daysAgo(FULL_RELEASE_MAX_AGE_DAYS + 1),
    };
    expect(quickRefusal({ changed: ['docs/TDD.md'], lastFull: old, now })).toContain(
      '(release-2026-12-01-aaaaaaaaaaaa) is 8 days old',
    );
    // A week to the day is still allowed.
    expect(
      quickRefusal({
        changed: [],
        lastFull: { ...old, at: daysAgo(FULL_RELEASE_MAX_AGE_DAYS) },
        now,
      }),
    ).toBeUndefined();
    const refused = quickRefusal({
      changed: ['docs/TDD.md', 'apps/egress/src/app.ts', 'pnpm-lock.yaml'],
      lastFull: full,
      now,
    });
    expect(refused).toContain('apps/egress/src/app.ts, pnpm-lock.yaml');
    expect(refused).not.toContain('docs/TDD.md');
    const many = Array.from({ length: 11 }, (_, i) => `packages/db/src/r${String(i)}.ts`);
    expect(quickRefusal({ changed: many, lastFull: full, now })).toContain('and 3 more');
  });

  it('tags a quick release apart, and finds the last full release among the tags', () => {
    const commit = 'fa284756a1c8a1b2c3d4e5f60718293a4b5c6d7e';
    const day = new Date('2026-12-09T08:00:00.000Z');
    expect(releaseTag(day, commit, false)).toBe('release-2026-12-09-fa284756a1c8');
    expect(releaseTag(day, commit, true)).toBe('release-2026-12-09-fa284756a1c8-quick');
    expect(
      lastFullRelease([
        { name: 'release-2026-12-06-d9c81d777dd4', at: daysAgo(4) },
        { name: 'release-2026-12-08-fa284756a1c8', at: daysAgo(2) },
        { name: 'release-2026-12-09-bbbbbbbbbbbb-quick', at: daysAgo(1) },
        { name: 'not-a-release', at: daysAgo(0) },
      ]),
    ).toEqual({ name: 'release-2026-12-08-fa284756a1c8', at: daysAgo(2) });
    expect(lastFullRelease([{ name: 'release-x-quick', at: now }])).toBeUndefined();
  });
});
