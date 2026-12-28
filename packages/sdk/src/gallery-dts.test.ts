// TC-RT-033 for the Gallery's panes (FR-13): every Gallery pane's component.js type-checks
// against dash.d.ts as the editor would. In its own file so it compiles in parallel with
// dash-dts.test.ts, with a time limit that leaves room for a growing Gallery on a busy machine
// (434 panes took 84 s with the site's browser checks running beside it; owner, 2026-11-16).
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { check, text } from './testing/dts-check.ts';

const GALLERY = new URL('../../../packages/gallery/panes/', import.meta.url);
const TEMPLATES = new URL('../../../packages/gallery/templates/', import.meta.url);

describe('dash.d.ts and the Gallery', () => {
  it('TC-RT-033 every Gallery pane compiles against dash.d.ts', () => {
    const files: Record<string, string> = {};
    for (const name of readdirSync(GALLERY))
      files[`gallery-${name}`] = readFileSync(new URL(`${name}/component.js`, GALLERY), 'utf8');
    expect(Object.keys(files).length).toBeGreaterThanOrEqual(11);
    // The pane templates for agents (FR-14.7, TC-MCP-014) compile the same way.
    for (const name of readdirSync(TEMPLATES))
      files[`template-${name}`] = readFileSync(new URL(`${name}/component.js`, TEMPLATES), 'utf8');
    const results = check(files);
    for (const [name, diagnostics] of results) expect(diagnostics.map(text), name).toEqual([]);
  }, 300_000);
});
