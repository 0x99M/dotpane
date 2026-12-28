// OQ-152: the site's colours live in src/styles/tokens.css, each with a light and a dark value,
// and nowhere else. These tests keep it so: a colour added to a page by hand would look right in
// one theme and wrong in the other.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = new URL('..', import.meta.url).pathname;
const TOKENS = readFileSync(join(SRC, 'styles/tokens.css'), 'utf8');

/** The declarations of one block of tokens.css: name → value. */
function block(css: string, opens: string): Map<string, string> {
  const at = css.indexOf(opens);
  if (at === -1) throw new Error(`no block ${opens}`);
  const body = css.slice(css.indexOf('{', at + opens.length - 1) + 1);
  const end = body.indexOf('}');
  const out = new Map<string, string>();
  for (const m of body.slice(0, end).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g))
    out.set(m[1] ?? '', (m[2] ?? '').trim());
  return out;
}

const light = block(TOKENS, ':root {');
const dark = block(TOKENS, ":root[data-theme='dark'] {");
const system = block(TOKENS, ":root[data-theme='system'] {");

/** Every file of the site's source, as paths from src/. */
function files(dir = SRC): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [relative(SRC, path)];
  });
}

/**
 * Where a colour written by hand is right, each with its reason. Everything else takes its
 * colours from the tokens.
 */
const BY_HAND: readonly { file: RegExp; why: string }[] = [
  { file: /^styles\/tokens\.css$/, why: 'the tokens themselves' },
  { file: /^content\//, why: 'posts, docs and example panes: code shown to the reader' },
  { file: /^components\/ClipmerMark\.astro$/, why: 'another product’s mark, in its own colours' },
  { file: /\.test\.ts$/, why: 'tests name colours to check them' },
];
/** One line of the page shell: the colour a browser gives its own bars before any script runs. */
const BY_HAND_LINES: readonly { file: string; line: RegExp; why: string }[] = [
  {
    file: 'layouts/Base.astro',
    line: /<meta name="theme-color" content="#eceef1" \/>/,
    why: 'the light page colour, for the browser’s bars; the theme script sets it from the tokens',
  },
];

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
const COLOUR_FUNCTION = /\b(?:rgba?|hsla?)\(\s*\d/g;

describe('the site’s colour tokens (OQ-152)', () => {
  it('TC-SITE-038 every token has a light and a dark value, and the two dark blocks are the same', () => {
    expect(light.size).toBeGreaterThan(60);
    expect([...dark.keys()]).toEqual([...light.keys()]);
    expect([...system.entries()]).toEqual([...dark.entries()]);
    // "Match my device" is dark only where the device asks for dark.
    expect(TOKENS).toMatch(
      /@media \(prefers-color-scheme: dark\) \{\s*:root\[data-theme='system'\] \{/,
    );
    // Each block says which scheme it is, so the browser's own controls follow.
    expect(TOKENS.match(/color-scheme: light;/g)).toHaveLength(1);
    expect(TOKENS.match(/color-scheme: dark;/g)).toHaveLength(2);
  });

  it('TC-SITE-038 the dark theme changes the surfaces and the text, and leaves the accent and what is dark in both', () => {
    for (const swaps of [
      '--page',
      '--card',
      '--wash',
      '--stage',
      '--ink',
      '--secondary',
      '--muted',
      '--line',
    ])
      expect(dark.get(swaps), swaps).not.toBe(light.get(swaps));
    for (const stays of ['--lime', '--on-accent', '--on-dark', '--dark', '--violet', '--blue'])
      expect(dark.get(stays), stays).toBe(light.get(stays));
    // The app's dark palette, where the role is the same.
    expect(dark.get('--page')).toBe('#111316');
    expect(dark.get('--card')).toBe('#1a1d21');
    expect(dark.get('--wash')).toBe('#24282d');
    expect(dark.get('--stage')).toBe('#15181b');
    expect(dark.get('--ink')).toBe('#f2f3f5');
    expect(dark.get('--muted')).toBe('#a3a9b3');
    expect(dark.get('--line')).toBe('#2e3338');
    expect(dark.get('--line-strong')).toBe('#6b727d');
    expect(dark.get('--lime-tint')).toBe('#2f3a12');
  });

  it('TC-SITE-038 no colour is written by hand outside the tokens and a short list of exceptions', () => {
    const found: string[] = [];
    for (const file of files()) {
      if (!/\.(astro|css|ts|js|mjs)$/.test(file)) continue;
      if (BY_HAND.some((b) => b.file.test(file))) continue;
      const lines = readFileSync(join(SRC, file), 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (BY_HAND_LINES.some((b) => b.file === file && b.line.test(line))) return;
        // Not colours: `&#38;` is a character, and "PR #412" is a word in the demo's to-do list.
        const real = [...line.matchAll(HEX)].filter((m) => {
          const before = line.slice(Math.max(0, m.index - 3), m.index);
          return !before.endsWith('&') && !before.endsWith('PR ');
        });
        if (real.length > 0 || COLOUR_FUNCTION.test(line))
          found.push(`${file}:${String(i + 1)}: ${line.trim().slice(0, 90)}`);
        COLOUR_FUNCTION.lastIndex = 0;
      });
    }
    expect(found).toEqual([]);
    // Every exception still exists (a stale one would hide a new colour).
    for (const b of BY_HAND_LINES)
      expect(readFileSync(join(SRC, b.file), 'utf8'), b.why).toMatch(b.line);
  });

  it('TC-SITE-038 every colour token a page uses is defined', () => {
    const named = new Set(light.keys());
    // Variables that are not colours, or that a component sets for itself.
    const OWN =
      /^--(mono|sans|u|accent|hm-|phone-gap|dash-|sd-|ls-|dd-|lg-|gx-|gp-|pp-|x$|y$|i$|n$|w$|h$)/;
    const missing = new Set<string>();
    for (const file of files()) {
      if (
        !/\.(astro|css|ts)$/.test(file) ||
        file.startsWith('content/') ||
        file.endsWith('.test.ts')
      )
        continue;
      const text = readFileSync(join(SRC, file), 'utf8');
      const sets = new Set([...text.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1] ?? ''));
      for (const m of text.matchAll(/var\((--[a-z0-9-]+)/g)) {
        const name = m[1] ?? '';
        if (!named.has(name) && !sets.has(name) && !OWN.test(name)) missing.add(`${file}: ${name}`);
      }
    }
    expect([...missing]).toEqual([]);
  });
});

describe('the theme script (OQ-152, SITE-07)', () => {
  const script = readFileSync(join(SRC, 'scripts/theme.js'), 'utf8');

  it('TC-SITE-038 keeps the choice in localStorage under dp.theme, and never in a cookie', () => {
    expect(script).toContain("var KEY = 'dp.theme';");
    expect(script).toContain('window.localStorage');
    const code = script
      .split('\n')
      .filter((line) => !line.trim().startsWith('//'))
      .join('\n');
    expect(code).not.toMatch(/cookie/i);
    // Nothing is fetched, and nothing is sent anywhere.
    expect(code).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|new Image|import\(/);
    // Light keeps nothing: the entry is removed, not set.
    expect(code).toMatch(/if \(choice === 'light'\) window\.localStorage\.removeItem\(KEY\)/);
  });

  it('TC-SITE-038 only `dark` and `system` are ever put on the page; anything else is light', () => {
    expect(script).toMatch(/value === 'dark' \|\| value === 'system' \? value : 'light'/);
    expect(script).toMatch(/if \(choice === 'light'\) root\.removeAttribute\('data-theme'\)/);
  });
});
