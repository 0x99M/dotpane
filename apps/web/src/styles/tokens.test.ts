// UI-BASIC §1: colours, radii, fonts, shadows and spacing come only from tokens.css. Components
// use token utilities, never raw colours or Tailwind's palette (which tokens.css removes, so a
// palette class would silently do nothing).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = new URL('..', import.meta.url).pathname;
const tokens = readFileSync(join(SRC, 'styles/tokens.css'), 'utf8');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.(tsx?|css)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

const PALETTE =
  /\b(?:bg|text|border|ring|outline|fill|stroke|from|to|via|divide|shadow|accent|caret|decoration)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black|white)\b/;
const RAW_COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch|oklab)\(/;

describe('design tokens (UI-BASIC §1)', () => {
  it('tokens.css defines the named tokens and resets Tailwind’s defaults', () => {
    for (const name of [
      '--color-bg',
      '--color-surface',
      '--color-text',
      '--color-muted',
      '--color-border',
      '--color-accent',
      '--radius-card',
      '--font-sans',
      '--font-mono',
      '--shadow-card',
      '--spacing',
    ])
      expect(tokens, name).toMatch(new RegExp(`${name}:\\s*[^;]+;`));
    for (const reset of [
      '--color-*: initial',
      '--radius-*: initial',
      '--font-*: initial',
      '--shadow-*: initial',
    ])
      expect(tokens).toContain(reset);
  });

  it('no raw colours or Tailwind palette classes outside tokens.css', () => {
    const offenders: string[] = [];
    for (const file of sources(SRC)) {
      if (file.endsWith('tokens.css')) continue;
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (PALETTE.test(line) || RAW_COLOUR.test(line))
            offenders.push(`${file.slice(SRC.length)}:${String(i + 1)}: ${line.trim()}`);
        });
    }
    expect(offenders).toEqual([]);
  });

  it('the checks catch what they should', () => {
    expect(PALETTE.test('className="bg-red-500"')).toBe(true);
    expect(PALETTE.test('className="text-white"')).toBe(true);
    expect(PALETTE.test('className="bg-surface text-muted"')).toBe(false);
    expect(RAW_COLOUR.test("color: '#ff0000'")).toBe(true);
    expect(RAW_COLOUR.test('background: rgb(0 0 0)')).toBe(true);
    expect(RAW_COLOUR.test('href="/c/#delete"')).toBe(false);
  });
  // --- OQ-152: light and dark ----------------------------------------------------------------

  /** `--color-x: #hex;` in a block of the file → { x: '#hex' } (colours written as hex only). */
  const hexes = (block: string): Record<string, string> =>
    Object.fromEntries(
      [...block.matchAll(/--color-([a-z-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map((m) => [
        m[1] ?? '',
        m[2] ?? '',
      ]),
    );
  const darkAt = tokens.indexOf(":root[data-theme='dark']");
  const light = hexes(tokens.slice(0, darkAt));
  const dark = { ...light, ...hexes(tokens.slice(darkAt)) };
  const luminance = (hex: string) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  };

  it('TC-A11Y-016 dark is the same tokens with other values, set by one attribute, and themes nothing it should not', () => {
    expect(darkAt).toBeGreaterThan(0);
    // One dark block, for one attribute: "Match my device" is settled in lib/theme.ts.
    expect(tokens.match(/data-theme/g)).toHaveLength(2); // the comment and the selector
    expect(tokens).not.toContain('prefers-color-scheme');
    const overridden = Object.keys(hexes(tokens.slice(darkAt)));
    // Every colour a component reads as text, fill or edge has a dark value.
    for (const name of [
      'bg',
      'surface',
      'surface-muted',
      'stage',
      'text',
      'muted',
      'border',
      'border-strong',
      'accent',
      'accent-hover',
      'accent-soft',
      'accent-tint',
      'accent-tint-strong',
      'on-accent',
      'danger',
      'danger-hover',
      'danger-soft',
      'on-danger',
      'success',
      'success-soft',
      'market-soft',
      'warning',
      'warning-soft',
      'focus',
      'grid-dot',
      'grid-dot-strong',
      'on-dark',
      'on-dark-muted',
      'danger-on-dark',
    ])
      expect(overridden, name).toContain(name);
    // A shared picture is drawn the same for everyone; sections and glows keep their colours.
    expect(overridden.filter((n) => /^(picture|section|glow)-/.test(n))).toEqual([]);
    // Nothing is named in the dark block that the light one does not have.
    expect(overridden.filter((n) => light[n] === undefined)).toEqual([]);
    for (const shadow of ['--shadow-card', '--shadow-overlay'])
      expect(tokens.slice(darkAt)).toContain(shadow);
  });

  it('TC-A11Y-016 every pair of text and ground reaches 4.5:1 in both themes (NFR-04)', () => {
    const pairs: [string, string][] = [
      ['text', 'bg'],
      ['text', 'surface'],
      ['text', 'surface-muted'],
      ['text', 'stage'],
      ['muted', 'bg'],
      ['muted', 'surface'],
      ['muted', 'surface-muted'],
      ['on-accent', 'accent'],
      ['on-accent', 'accent-hover'],
      ['text', 'accent-soft'],
      ['text', 'accent-tint'],
      ['muted', 'accent-tint'],
      ['text', 'accent-tint-strong'],
      ['muted', 'accent-tint-strong'],
      ['on-dark', 'text'],
      ['on-dark-muted', 'text'],
      ['danger-on-dark', 'text'],
      ['danger', 'surface'],
      ['danger', 'bg'],
      ['danger', 'danger-soft'],
      ['on-danger', 'danger'],
      ['on-danger', 'danger-hover'],
      ['success', 'surface'],
      ['success', 'success-soft'],
      ['warning', 'surface'],
      ['warning', 'warning-soft'],
      ['text', 'warning-soft'],
      ['text', 'market-soft'],
      ['text', 'success-soft'],
    ];
    const low: string[] = [];
    for (const [theme, values] of [
      ['light', light],
      ['dark', dark],
    ] as const)
      for (const [fg, bg] of pairs) {
        const ratio = contrast(values[fg] ?? '', values[bg] ?? '');
        if (!(ratio >= 4.5)) low.push(`${theme}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
      }
    expect(low).toEqual([]);
    // The focus ring and a strong edge are seen against the page and a card (3:1, WCAG 1.4.11).
    for (const values of [light, dark])
      for (const [mark, ground] of [
        ['focus', 'bg'],
        ['focus', 'surface'],
        ['border-strong', 'surface'],
      ] as const)
        expect(
          contrast(values[mark] ?? '', values[ground] ?? ''),
          `${mark} on ${ground}`,
        ).toBeGreaterThanOrEqual(3);
  });
});
