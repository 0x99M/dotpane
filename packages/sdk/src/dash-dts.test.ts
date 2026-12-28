// TC-RT-033: dash.d.ts type-checks the pane templates, the fixture panes and the public site's
// example panes (the code /panes/<slug> publishes) as the editor would (JS with checkJs, not
// strict), and reports the expected diagnostics for a misuse fixture. The Gallery's panes
// (FR-13) are checked in gallery-dts.test.ts, a separate file so they compile in parallel.
import { ManifestSchema, PANE_TEMPLATES } from '@dotpane/shared';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { templateFiles } from '../../../apps/api/src/panes/templates.ts';
import { check, text } from './testing/dts-check.ts';

const FIXTURES = new URL('../../../tests/fixtures/panes/', import.meta.url);
const SITE_EXAMPLES = new URL('../../../apps/site/src/content/panes/', import.meta.url);
/** The four files the app stores for a pane (packages/shared PaneFile). */
const PANE_FILES = ['component.js', 'index.html', 'manifest.json', 'style.css'];

describe('dash.d.ts', () => {
  it('TC-RT-033 templates and fixture panes compile against dash.d.ts', () => {
    const files: Record<string, string> = {};
    for (const template of PANE_TEMPLATES)
      files[`template-${template}`] = templateFiles(template, 'T').js;
    for (const name of readdirSync(FIXTURES))
      files[`fixture-${name}`] = readFileSync(new URL(`${name}/component.js`, FIXTURES), 'utf8');
    for (const name of readdirSync(SITE_EXAMPLES))
      files[`site-${name}`] = readFileSync(new URL(`${name}/component.js`, SITE_EXAMPLES), 'utf8');
    expect(Object.keys(files).length).toBeGreaterThanOrEqual(PANE_TEMPLATES.length + 4 + 8);
    const results = check(files);
    for (const [name, diagnostics] of results) expect(diagnostics.map(text), name).toEqual([]);
  }, 60_000);

  it('TC-RT-033 a misuse fixture fails with the expected diagnostics', () => {
    const misuse = [
      'dash.fetch(42);', // TS2345: number is not a string
      "dash.fetch('https://x.example.org', { method: 'TRACE' });", // TS2322: not a DashMethod
      "dash.storage.put('k', 1);", // TS2339: no such method
      "dash.refresh('15', () => 1);", // TS2345
      'dash.props = {};', // TS2540: read-only
      'dash.emit();', // TS2554: expected arguments
    ].join('\n');
    const diagnostics = check({ misuse }).get('misuse') ?? [];
    const byLine = diagnostics.map((d) => [
      d.file?.getLineAndCharacterOfPosition(d.start ?? 0).line,
      d.code,
    ]);
    expect(byLine).toEqual([
      [0, 2345],
      [1, 2322],
      [2, 2339],
      [3, 2345],
      [4, 2540],
      [5, 2554],
    ]);
  }, 60_000);
});

describe('pane fixtures', () => {
  it('every fixture has the four files and a valid manifest (TEST-PLAN §6.2)', () => {
    for (const name of readdirSync(FIXTURES)) {
      const dir = new URL(`${name}/`, FIXTURES);
      expect(readdirSync(dir).sort(), name).toEqual(PANE_FILES);
      const manifest: unknown = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
      expect(ManifestSchema.safeParse(manifest).success, name).toBe(true);
    }
  });

  it('every site example pane has the four files, page.json and a valid manifest', () => {
    const names = readdirSync(SITE_EXAMPLES);
    expect(names).toHaveLength(8);
    for (const name of names) {
      const dir = new URL(`${name}/`, SITE_EXAMPLES);
      expect(readdirSync(dir).sort(), name).toEqual([...PANE_FILES, 'page.json'].sort());
      const manifest: unknown = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
      const parsed = ManifestSchema.safeParse(manifest);
      expect(parsed.error?.issues ?? [], name).toEqual([]);
    }
  });
});
