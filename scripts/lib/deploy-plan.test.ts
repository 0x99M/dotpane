// scripts/lib/deploy-plan.ts: a deploy skips a service only when what is live is known to be
// built from an unchanged image; anything uncertain deploys (OQ-84).
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  affectedServices,
  type LiveState,
  planDeploy,
  SERVICE_EXTRAS,
  SERVICE_PACKAGES,
  uploadEmpties,
  uploadFate,
  WAVES,
  wavesFor,
  type WorkspacePackage,
} from './deploy-plan.ts';

// The repository's workspace graph (workspace deps only), as deploy-prod.ts reads it.
const PACKAGES: WorkspacePackage[] = [
  {
    name: '@dotpane/api',
    dir: 'apps/api',
    deps: [
      '@dotpane/crypto',
      '@dotpane/db',
      '@dotpane/net-guard',
      '@dotpane/shared',
      '@dotpane/egress',
      '@dotpane/mock-upstream',
    ],
  },
  {
    name: '@dotpane/egress',
    dir: 'apps/egress',
    deps: ['@dotpane/crypto', '@dotpane/net-guard', '@dotpane/shared', '@dotpane/mock-upstream'],
  },
  { name: '@dotpane/jobs', dir: 'apps/jobs', deps: ['@dotpane/db'] },
  { name: '@dotpane/site', dir: 'apps/site', deps: [] },
  { name: '@dotpane/usercontent', dir: 'apps/usercontent', deps: ['@dotpane/sdk'] },
  {
    name: '@dotpane/web',
    dir: 'apps/web',
    deps: ['@dotpane/crypto', '@dotpane/frame-host', '@dotpane/sdk', '@dotpane/shared'],
  },
  { name: '@dotpane/config', dir: 'packages/config', deps: [] },
  { name: '@dotpane/crypto', dir: 'packages/crypto', deps: [] },
  { name: '@dotpane/db', dir: 'packages/db', deps: ['@dotpane/crypto', '@dotpane/shared'] },
  { name: '@dotpane/frame-host', dir: 'packages/frame-host', deps: ['@dotpane/shared'] },
  { name: '@dotpane/net-guard', dir: 'packages/net-guard', deps: ['@dotpane/shared'] },
  {
    name: '@dotpane/sdk',
    dir: 'packages/sdk',
    deps: ['@dotpane/crypto', '@dotpane/shared', '@dotpane/frame-host'],
  },
  { name: '@dotpane/shared', dir: 'packages/shared', deps: [] },
  { name: '@dotpane/mock-upstream', dir: 'tooling/mock-upstream', deps: [] },
];
const ALL = Object.keys(SERVICE_PACKAGES);
const affected = (...files: string[]) => [...affectedServices(files, PACKAGES)].sort();

describe('affectedServices', () => {
  it('a service is affected by its own app and every package it reaches', () => {
    expect(affected('apps/web/src/features/auth/SignInForm.tsx')).toEqual(['web']);
    // jobs-referrals runs the api's image (TDD §18).
    expect(affected('apps/api/src/auth/auth.controller.ts')).toEqual(['api', 'jobs-referrals']);
    expect(affected('apps/jobs/src/cleanup.ts')).toEqual(['jobs-cleanup', 'jobs-rollup']);
    expect(affected('packages/db/src/schema.ts')).toEqual([
      'api',
      'jobs-cleanup',
      'jobs-referrals',
      'jobs-rollup',
    ]);
    // sdk → usercontent and web; frame-host reaches web directly and usercontent through sdk.
    expect(affected('packages/frame-host/src/host.ts')).toEqual(['usercontent', 'web']);
    expect(affected('packages/shared/src/index.ts')).toEqual([
      'api',
      'egress',
      'jobs-cleanup',
      'jobs-referrals',
      'jobs-rollup',
      'usercontent',
      'web',
    ]);
    // api depends on egress's package (its contract types), so an egress change rebuilds both.
    expect(affected('apps/egress/src/server.ts')).toEqual(['api', 'egress', 'jobs-referrals']);
  });

  it('a folder an image copies in from another package affects that service only', () => {
    // The Gallery's pictures are the site's files and the web image's too (OQ-116, screen 12).
    expect(affected('apps/site/public/gallery/clock.webp')).toEqual(['web']);
    expect(
      affected('apps/site/public/gallery/clock.webp', 'apps/site/src/data/gallery.json'),
    ).toEqual(['web']);
    expect(affected('apps/site/public/og/home.png')).toEqual([]);
  });

  it('every folder a Dockerfile copies from outside the pruned tree is a listed extra', () => {
    const root = new URL('../../', import.meta.url);
    for (const [service, pkg] of Object.entries(SERVICE_PACKAGES)) {
      const dir = PACKAGES.find((p) => p.name === pkg)?.dir ?? '';
      const dockerfile = readFileSync(new URL(`${dir}/Dockerfile`, root), 'utf8');
      const copied = [
        ...dockerfile.matchAll(/^COPY --from=prune \/app\/(?!out\/)(\S+?)\/? /gmu),
      ].map((m) => m[1]);
      expect(copied, service).toEqual([...(SERVICE_EXTRAS[service] ?? [])]);
    }
  });

  it('docs, tests, scripts, the site and test files affect nothing', () => {
    expect(
      affected(
        'docs/TDD.md',
        'tests/e2e/specs/auth.spec.ts',
        'scripts/lib/deploy.ts',
        '.github/workflows/ci.yml',
        'tooling/vitest/zero-skip.ts',
        'apps/site/src/pages/index.astro',
        'apps/api/src/billing/billing.int.test.ts',
        'apps/web/src/features/auth/sign-in.test.tsx',
        'CLAUDE.md',
        'eslint.config.js',
      ),
    ).toEqual([]);
  });

  it('root build files, shared config and unknown paths affect every service', () => {
    for (const file of [
      'pnpm-lock.yaml',
      'package.json',
      'turbo.json',
      '.npmrc',
      '.dockerignore',
      'tsconfig.json',
      'packages/config/tsconfig.base.json',
      'somewhere/new.ts',
    ])
      expect(affected(file), file).toEqual([...ALL].sort());
  });

  it('a Dockerfile is part of its service', () => {
    expect(affected('apps/usercontent/Dockerfile')).toEqual(['usercontent']);
  });
});

describe('planDeploy', () => {
  const head = 'b'.repeat(40);
  const base = 'a'.repeat(40);
  const live = Object.fromEntries(ALL.map((s) => [s, `dep-${s}`]));
  const state: LiveState = Object.fromEntries(
    ALL.map((s) => [s, { commit: base, deployment: `dep-${s}` }]),
  );
  const plan = (o: Partial<Parameters<typeof planDeploy>[0]> = {}) =>
    planDeploy({
      services: ALL,
      live,
      state,
      changedSince: (c) => (c === base ? ['apps/web/src/app/page.tsx'] : undefined),
      packages: PACKAGES,
      all: false,
      ...o,
    });

  it('deploys only the services whose image changed since their recorded commit', () => {
    const p = plan();
    expect(p.deploy).toEqual(['web']);
    expect(p.reasons).toEqual({ web: `changed since ${base.slice(0, 12)}` });
    expect(p.unchanged.map((u) => u.service)).toEqual(ALL.filter((s) => s !== 'web'));
  });

  it('nothing changed in any image: nothing to deploy', () => {
    expect(plan({ changedSince: () => ['docs/PRD.md'] }).deploy).toEqual([]);
  });

  it('deploys when what is live is not what this machine recorded', () => {
    const withoutUsercontent = Object.fromEntries(
      Object.entries(state).filter(([s]) => s !== 'usercontent'),
    );
    const p = plan({
      live: { ...live, api: 'dep-redeployed-by-railway', egress: null },
      state: withoutUsercontent,
    });
    expect(p.deploy).toEqual(['egress', 'api', 'usercontent', 'web']);
    expect(p.reasons).toMatchObject({
      egress: 'never deployed',
      api: 'live deployment not recorded by deploy:prod',
      usercontent: 'live deployment not recorded by deploy:prod',
    });
  });

  it('deploys when the recorded commit is not an ancestor of HEAD', () => {
    const p = plan({ state: { ...state, api: { commit: head, deployment: 'dep-api' } } });
    expect(p.deploy).toEqual(['api', 'web']);
    expect(p.reasons['api']).toBe(`${head.slice(0, 12)} is not an ancestor of HEAD`);
  });

  it('--all deploys everything', () => {
    expect(plan({ all: true }).deploy).toEqual(ALL);
  });
});

describe('wavesFor', () => {
  it('keeps egress, then api, then usercontent (LR-80), then the rest, dropping empty waves', () => {
    expect(WAVES.flat().sort()).toEqual([...ALL].sort());
    expect(wavesFor(ALL)).toEqual([
      ['egress'],
      ['api'],
      ['usercontent'],
      ['web', 'jobs-cleanup', 'jobs-rollup', 'jobs-referrals'],
    ]);
    expect(wavesFor(['web', 'usercontent'])).toEqual([['usercontent'], ['web']]);
    expect(wavesFor(['web', 'api'])).toEqual([['api'], ['web']]);
    expect(wavesFor([])).toEqual([]);
  });

  it('one at a time, every service is its own wave, in the same order', () => {
    expect(wavesFor(ALL, true)).toEqual([
      ['egress'],
      ['api'],
      ['usercontent'],
      ['web'],
      ['jobs-cleanup'],
      ['jobs-rollup'],
      ['jobs-referrals'],
    ]);
    expect(wavesFor(['web', 'jobs-rollup', 'api'], true)).toEqual([
      ['api'],
      ['web'],
      ['jobs-rollup'],
    ]);
    expect(wavesFor([], true)).toEqual([]);
  });
});

describe('uploadEmpties (LR-10)', () => {
  it('empties only what a service never reaches; packages/config always stays', () => {
    const egress = uploadEmpties('egress', PACKAGES);
    expect(egress).toContain('apps/site');
    expect(egress).toContain('apps/web');
    expect(egress).not.toContain('packages/net-guard');
    expect(egress).not.toContain('apps/egress');
    // The api reaches egress and mock-upstream through its dev dependencies (its tests).
    const api = uploadEmpties('api', PACKAGES);
    expect(api).not.toContain('apps/egress');
    expect(api).toContain('apps/web');
    for (const service of Object.keys(SERVICE_PACKAGES)) {
      const empties = uploadEmpties(service, PACKAGES);
      expect(empties, service).not.toContain('packages/config');
      expect(empties, service).not.toContain(
        PACKAGES.find((p) => p.name === SERVICE_PACKAGES[service])?.dir,
      );
      expect(empties, service).toEqual([...empties].sort());
    }
    // jobs-referrals runs the api's image, so it uploads the same.
    expect(uploadEmpties('jobs-referrals', PACKAGES)).toEqual(api);
  });

  it("an emptied package keeps its package.json and what the service's image copies in", () => {
    expect(uploadEmpties('web', PACKAGES)).toContain('apps/site');
    const fate = (service: string, path: string) => uploadFate(service, 'apps/site', path);
    expect(fate('web', 'apps/site/package.json')).toBe('keep');
    expect(fate('web', 'apps/site/src')).toBe('remove');
    expect(fate('web', 'apps/site/public')).toBe('descend');
    expect(fate('web', 'apps/site/public/og')).toBe('remove');
    expect(fate('web', 'apps/site/public/gallery')).toBe('keep');
    expect(fate('web', 'apps/site/public/gallery/clock.webp')).toBe('keep');
    // No other service's image has the pictures.
    expect(fate('api', 'apps/site/public')).toBe('remove');
    expect(fate('api', 'apps/site/package.json')).toBe('keep');
  });
});
