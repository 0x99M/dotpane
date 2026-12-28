// `pnpm lint` in pieces (scripts/lint.ts, OQ-159): together they are `eslint .`.
import { describe, expect, it } from 'vitest';

import { lintChunks, PACKAGE_ROOTS } from './lint-chunks.ts';

describe('the pieces lint runs in', () => {
  const chunks = lintChunks({
    apps: ['web', 'api'],
    packages: ['shared'],
    tooling: [],
  });

  it('has one piece for each package folder, in order, then the rest', () => {
    expect(chunks.map((c) => c.label)).toEqual([
      'apps/api',
      'apps/web',
      'packages/shared',
      'the rest',
    ]);
  });

  it('gives each package piece its folder, and lets a folder with nothing to lint pass', () => {
    expect(chunks[0]?.args).toEqual(['--no-error-on-unmatched-pattern', 'apps/api']);
  });

  it('lints everything else in the last piece: the whole repository less the package folders', () => {
    expect(chunks.at(-1)?.args).toEqual([
      '--ignore-pattern',
      'apps/*/',
      '--ignore-pattern',
      'packages/*/',
      '--ignore-pattern',
      'tooling/*/',
      '.',
    ]);
    // Every root whose folders are pieces is left out of the rest, and no other.
    expect(chunks.at(-1)?.args.filter((a) => a.endsWith('/*/'))).toHaveLength(PACKAGE_ROOTS.length);
  });

  it('is only the rest when there are no packages', () => {
    expect(lintChunks({ apps: [], packages: [], tooling: [] }).map((c) => c.label)).toEqual([
      'the rest',
    ]);
  });
});
