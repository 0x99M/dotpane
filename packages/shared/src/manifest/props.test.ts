import { describe, expect, it } from 'vitest';

import {
  PROP_VALUE_LIMITS,
  PROPS_MAX_BYTES,
  effectiveProps,
  propValueIssues,
  validateProps,
} from './props.ts';
import { type Manifest, ManifestSchema } from './schema.ts';

const manifest: Manifest = ManifestSchema.parse({
  name: 'Props',
  size: { default: [2, 2] },
  props: {
    title: { type: 'string', label: 'Title', default: 'Hello' },
    note: { type: 'string', label: 'Note' },
    refresh: { type: 'number', label: 'Refresh', default: 60, min: 15, max: 3600 },
    ratio: { type: 'number', label: 'Ratio' },
    drafts: { type: 'boolean', label: 'Drafts', default: false },
    sort: { type: 'select', label: 'Sort', options: ['newest', 'oldest'], default: 'newest' },
    repos: { type: 'string[]', label: 'Repos', default: ['a/b'] },
  },
});

const def = (name: string) => {
  const d = manifest.props[name];
  if (d === undefined) throw new Error(name);
  return d;
};
const messages = (name: string, value: unknown) =>
  propValueIssues(name, def(name), value).map((i) => `${i.path}: ${i.message}`);

describe('propValueIssues (FR-05.2)', () => {
  it('accepts values of the declared type within bounds', () => {
    const ok: [string, unknown][] = [
      ['title', ''],
      ['title', 'x'.repeat(PROP_VALUE_LIMITS.maxStringLength)],
      ['refresh', 15],
      ['refresh', 3600],
      ['ratio', -1.5],
      ['drafts', true],
      ['sort', 'oldest'],
      ['repos', []],
      ['repos', Array.from({ length: PROP_VALUE_LIMITS.maxListItems }, () => 'x')],
    ];
    for (const [name, value] of ok) expect(messages(name, value), name).toEqual([]);
  });

  it('rejects the wrong type, out-of-range numbers, unknown options and bad list items', () => {
    expect(messages('title', 1)).toEqual(['props.title: must be a string']);
    expect(messages('title', 'x'.repeat(1001))).toEqual([
      'props.title: must be at most 1000 characters',
    ]);
    expect(messages('refresh', '60')).toEqual(['props.refresh: must be a number']);
    expect(messages('refresh', Number.NaN)).toEqual(['props.refresh: must be a number']);
    expect(messages('refresh', Number.POSITIVE_INFINITY)).toEqual([
      'props.refresh: must be a number',
    ]);
    expect(messages('refresh', 14)).toEqual(['props.refresh: must be at least 15']);
    expect(messages('refresh', 3601)).toEqual(['props.refresh: must be at most 3600']);
    expect(messages('drafts', 'true')).toEqual(['props.drafts: must be true or false']);
    expect(messages('sort', 'random')).toEqual(['props.sort: must be one of: newest, oldest']);
    expect(messages('sort', 1)).toEqual(['props.sort: must be one of: newest, oldest']);
    expect(messages('repos', 'a/b')).toEqual(['props.repos: must be a list of strings']);
    expect(messages('repos', ['ok', 2, 'x'.repeat(1001)])).toEqual([
      'props.repos.1: must be a string',
      'props.repos.2: must be at most 1000 characters',
    ]);
    expect(
      messages(
        'repos',
        Array.from({ length: 51 }, () => 'x'),
      ),
    ).toEqual(['props.repos: must have at most 50 items']);
  });
});

describe('validateProps', () => {
  it('collects issues across props, including unknown names (own keys only)', () => {
    expect(
      validateProps(manifest, { title: 'ok', refresh: 1, nope: 1, constructor: 1 }).map(
        (i) => i.path,
      ),
    ).toEqual(['props.refresh', 'props.nope', 'props.constructor']);
    expect(validateProps(manifest, {})).toEqual([]);
  });

  it('TC-PN-017 refuses settings over 32 KB together, though each value is valid (LR-68)', () => {
    const item = 'x'.repeat(PROP_VALUE_LIMITS.maxStringLength);
    const items = Math.ceil((PROPS_MAX_BYTES + 1) / item.length);
    const big = {
      repos: Array.from({ length: Math.min(items, PROP_VALUE_LIMITS.maxListItems) }, () => item),
      note: item,
      title: item,
    };
    expect(messages('repos', big.repos)).toEqual([]);
    const issues = validateProps(manifest, big);
    expect(JSON.stringify(big).length).toBeGreaterThan(PROPS_MAX_BYTES);
    expect(issues.map((i) => i.path)).toEqual(['props']);
    expect(validateProps(manifest, { repos: [item], title: 'ok' })).toEqual([]);
  });
});

describe('effectiveProps (OQ-30)', () => {
  it('keeps valid stored values, falls back to defaults, drops unknown and default-less invalid ones', () => {
    expect(
      effectiveProps(manifest, {
        title: 'Mine',
        note: 5, // invalid, no default → omitted
        refresh: 1, // invalid → default
        sort: 'oldest',
        gone: 'renamed in v2', // no longer declared → dropped
        constructor: 'x',
      }),
    ).toEqual({ title: 'Mine', refresh: 60, drafts: false, sort: 'oldest', repos: ['a/b'] });
  });

  it('gives every default when nothing is stored', () => {
    expect(effectiveProps(manifest, {})).toEqual({
      title: 'Hello',
      refresh: 60,
      drafts: false,
      sort: 'newest',
      repos: ['a/b'],
    });
  });
});
