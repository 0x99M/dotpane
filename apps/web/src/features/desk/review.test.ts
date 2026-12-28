// TEST-PLAN §3.31 (DK): what the operator desk works out for the reader (FR-24.3).
import type { DeskMarketVersion } from '@dotpane/shared';
import { describe, expect, it } from 'vitest';

import { diffCount, lineDiff, manifestFacts, marketChecks, wallChecks } from './review.ts';

describe('the desk’s comparison and checks (FR-24.3)', () => {
  it('TC-DK-010 marks the lines that went and the lines that came, in order, and nothing else', () => {
    const before = 'a\nb\nc\nd';
    const after = 'a\nB\nc\nd\ne';
    const lines = lineDiff(before, after) ?? [];
    expect(lines.map((l) => `${l.kind[0] ?? ''}${l.text}`)).toEqual([
      'sa',
      'rb',
      'aB',
      'sc',
      'sd',
      'ae',
    ]);
    expect(diffCount(lines)).toEqual({ added: 2, removed: 1 });
    expect(diffCount(lineDiff(before, before) ?? [])).toEqual({ added: 0, removed: 0 });
    expect(lineDiff('', 'x')).toEqual([{ kind: 'added', text: 'x' }]);
    expect(lineDiff('x', '')).toEqual([{ kind: 'removed', text: 'x' }]);
    // Too long to compare: said, not guessed.
    expect(lineDiff('x\n'.repeat(1600), 'y')).toBeUndefined();
  });

  it('TC-DK-011 says what to look at: a new host, a new key, hidden characters, missing pictures, a link that is not https', () => {
    const files = (number: number, manifest: unknown, js = '') => ({
      number,
      manifest,
      html: '',
      css: '',
      js,
    });
    const listing = (over: Partial<DeskMarketVersion>): DeskMarketVersion => ({
      id: '01930000-0000-7000-8000-0000000000a1',
      name: 'Board',
      seller: 'n•••@example.com',
      status: 'published',
      latestVersion: 2,
      version: files(2, { network: ['api.example.com'], secrets: { KEY: {} } }),
      approved: files(1, { network: ['api.example.com'], secrets: { KEY: {} } }),
      pictures: [],
      ...over,
    });
    expect(manifestFacts({ network: ['a.example'], secrets: { A: {}, B: {} } })).toEqual({
      hosts: ['a.example'],
      slots: ['A', 'B'],
    });
    // A manifest that is not what it should be is read as having nothing, never trusted.
    expect(manifestFacts('nonsense')).toEqual({ hosts: [], slots: [] });

    const same = marketChecks(listing({}));
    expect(same.map((c) => c.ok)).toEqual([true, true, true, false]);
    expect(same[3]?.text).toBe('Pictures: 0 of 3');

    const more = marketChecks(
      listing({
        version: files(
          2,
          { network: ['api.example.com', 'evil.example'], secrets: { KEY: {}, OTHER: {} } },
          'x\u202e',
        ),
      }),
    );
    expect(more.map((c) => [c.ok, c.text])).toEqual([
      [false, 'New host: evil.example'],
      [false, 'Asks for a new key: OTHER'],
      [false, '1 hidden character in the code: written out where they are'],
      [false, 'Pictures: 0 of 3'],
    ]);
    expect(marketChecks(listing({ approved: null }))[0]).toEqual({
      ok: true,
      text: 'Calls api.example.com',
    });

    const version = {
      name: 'P',
      by: 'P',
      tagline: '',
      link: 'https://p.example',
      categories: ['saas'],
      html: '',
      css: '',
      js: '',
    };
    expect(wallChecks(version).map((c) => c.ok)).toEqual([true, true, true, false]);
    expect(wallChecks({ ...version, link: 'http://p.example' })[1]).toEqual({
      ok: false,
      text: 'The link is not https',
    });
  });
});
