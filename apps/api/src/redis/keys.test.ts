// LR-69: the patterns of an account's Redis keys, matched in one pass.
import { describe, expect, it } from 'vitest';

import { globToRegExp } from './keys.ts';

describe('globToRegExp', () => {
  it('only * is special; every other character, and the whole key, must match', () => {
    const re = globToRegExp('rl:magic:a.b+c:*');
    expect(re.test('rl:magic:a.b+c:1')).toBe(true);
    expect(re.test('rl:magic:a.b+c:')).toBe(true);
    expect(re.test('rl:magic:aXb+c:1')).toBe(false);
    expect(re.test('x:rl:magic:a.b+c:1')).toBe(false);
    expect(globToRegExp('usage:u1:*').test('usage:u10:2026-11')).toBe(false);
    expect(globToRegExp('alert:key:i1:*').test('alert:key:i1:a\nb')).toBe(true);
    expect(globToRegExp('a[b]?(c)').test('a[b]?(c)')).toBe(true);
    expect(globToRegExp('a[b]?(c)').test('ab')).toBe(false);
  });
});
