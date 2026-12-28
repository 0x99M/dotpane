import { describe, expect, it } from 'vitest';

import { undocumentedDependencies } from './deps.ts';

const md =
  '| Package | Used by | Why |\n| --- | --- | --- |\n| `fastify` | mock-upstream | HTTP server |\n';

describe('dependency justification (TC-STA-007)', () => {
  it('accepts documented and workspace dependencies', () => {
    const pkgs = [
      { path: 'a', json: { dependencies: { fastify: '5.0.0', '@dotpane/shared': 'workspace:*' } } },
    ];
    expect(undocumentedDependencies(pkgs, md)).toEqual([]);
  });

  it('reports undocumented runtime dependencies, ignoring devDependencies', () => {
    const pkgs = [
      {
        path: 'b/package.json',
        json: { dependencies: { leftpad: '1.0.0' }, devDependencies: { x: '1' } },
      },
    ];
    expect(undocumentedDependencies(pkgs, md)).toEqual(['b/package.json: leftpad']);
  });
});
