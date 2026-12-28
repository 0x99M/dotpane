import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { DEFAULT_LIMITS } from '../limits.ts';
import { checkCodeSize, parseManifestText } from './parse.ts';
import { ManifestSchema } from './schema.ts';

const dir = new URL('../../../../tests/fixtures/manifests/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dir), 'utf8');
const valid = readdirSync(new URL('valid/', dir)).filter((f) => f.endsWith('.json'));
const invalid = readdirSync(new URL('invalid/', dir)).filter((f) => f.endsWith('.json'));

interface InvalidFixture {
  expectPath: string;
  manifest: unknown;
}

const base = JSON.parse(read('valid/github-pr-board.json')) as Record<string, unknown>;

function errorsFor(manifest: unknown) {
  const r = parseManifestText(JSON.stringify(manifest));
  return r.ok ? [] : r.errors;
}

describe('TC-PN-010 manifest schema (TDD §7)', () => {
  it('has fixtures for both outcomes', () => {
    expect(valid.length).toBeGreaterThanOrEqual(4);
    expect(invalid.length).toBeGreaterThanOrEqual(40);
  });

  it.each(valid)('TC-PN-010 accepts valid/%s', (file) => {
    const r = parseManifestText(read(`valid/${file}`));
    expect(r.ok ? [] : r.errors).toEqual([]);
  });

  it.each(invalid)('TC-PN-010 rejects invalid/%s at the expected path', (file) => {
    const fixture = JSON.parse(read(`invalid/${file}`)) as InvalidFixture;
    const errors = errorsFor(fixture.manifest);
    expect(errors).not.toEqual([]);
    expect(errors.map((e) => e.path)).toContain(fixture.expectPath);
    for (const e of errors) expect(e.file).toBe('manifest.json');
  });

  it('TC-PN-010 rejects 31 props, 11 slots and 21 network entries', () => {
    const props = Object.fromEntries(
      Array.from({ length: 31 }, (_, i) => [`p${i}`, { type: 'boolean', label: 'b' }]),
    );
    expect(errorsFor({ ...base, props }).map((e) => e.path)).toContain('props');

    const hosts = Array.from({ length: 11 }, (_, i) => `h${i}.example.org`);
    const secrets = Object.fromEntries(hosts.map((h, i) => [`S${i}`, { label: 's', hosts: [h] }]));
    expect(errorsFor({ ...base, secrets, network: hosts }).map((e) => e.path)).toContain('secrets');

    const network = Array.from({ length: 21 }, (_, i) => `h${i}.example.org`);
    expect(errorsFor({ ...base, secrets: {}, network }).map((e) => e.path)).toContain('network');
  });

  it('TC-PN-010 rejects a manifest over the byte limit (UTF-8 bytes), accepts one at the limit', () => {
    const text = (pad: number) => JSON.stringify({ ...base, description: 'é'.repeat(pad) });
    const over = text(DEFAULT_LIMITS.manifestBytes); // 2 bytes per é: well over
    const r = parseManifestText(over);
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.errors[0]?.message).toMatch(/at most 16384 bytes/);
    const atLimit = parseManifestText(JSON.stringify(base), {
      maxBytes: JSON.stringify(base).length,
    });
    expect(atLimit.ok).toBe(true);
  });

  it('TC-PN-010 reports invalid JSON on the whole file', () => {
    const r = parseManifestText('{not json');
    expect(r.ok ? [] : r.errors).toEqual([
      {
        file: 'manifest.json',
        path: '',
        message: expect.stringMatching(/^invalid JSON/) as string,
      },
    ]);
  });

  it('TC-PN-010 rejects wildcards over a public suffix when a PSL check is injected (OQ-46/56)', () => {
    const m = { ...base, secrets: {}, network: ['*.co.uk'] };
    expect(errorsFor(m)).toEqual([]); // structural rules alone cannot know co.uk is a suffix
    const r = parseManifestText(JSON.stringify(m), { isPublicSuffix: (d) => d === 'co.uk' });
    expect(r.ok ? [] : r.errors.map((e) => e.path)).toEqual(['network.0']);
  });

  it('applies defaults: required=false, empty props/secrets/network', () => {
    const m = ManifestSchema.parse({
      name: 'n',
      size: { default: [1, 1] },
      secrets: {},
      network: [],
    });
    expect(m).toEqual({
      name: 'n',
      size: { default: [1, 1] },
      props: {},
      secrets: {},
      network: [],
    });
    const slot = ManifestSchema.parse({
      ...base,
      secrets: { A: { label: 'a', hosts: ['api.github.com'] } },
    });
    expect(slot.secrets['A']?.required).toBe(false);
  });

  it('`card` (OQ-116) is a true or false a pane may give, and is never filled in', () => {
    // Left out, it stays out: a manifest from before reads the same as before.
    expect('card' in ManifestSchema.parse(base)).toBe(false);
    expect(ManifestSchema.parse({ ...base, card: false }).card).toBe(false);
    expect(ManifestSchema.parse({ ...base, card: true }).card).toBe(true);
    expect(errorsFor({ ...base, card: 'none' })[0]?.path).toBe('card');
  });

  it('names unknown keys in the message', () => {
    expect(errorsFor({ ...base, permissions: [] })[0]?.message).toContain('permissions');
  });
});

describe('code size (FR-04.9)', () => {
  it('counts UTF-8 bytes across html + css + js and blames the largest file', () => {
    expect(checkCodeSize({ html: 'a', css: 'b', js: 'c' }, 3)).toEqual([]);
    const issues = checkCodeSize({ html: 'a', css: 'b', js: 'é' }, 3); // é is 2 bytes → 4 bytes
    expect(issues).toEqual([
      { file: 'component.js', path: '', message: 'html + css + js is 4 bytes; the limit is 3' },
    ]);
    expect(checkCodeSize({ html: 'x'.repeat(10), css: '', js: '' }, 5)[0]?.file).toBe('index.html');
  });
});
