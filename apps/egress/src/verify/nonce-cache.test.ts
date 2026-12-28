import { EGRESS } from '@dotpane/shared';
import { describe, expect, it } from 'vitest';

import { NonceCache } from './nonce-cache.ts';

const nonce = (i: number) => i.toString(16).padStart(32, '0');

describe('NonceCache', () => {
  it('TC-EG-013 holds at most 50,000 nonces, evicting the oldest; expiry is 60 s', () => {
    const cache = new NonceCache();
    const t0 = 1_000_000;
    for (let i = 0; i <= EGRESS.nonceCacheSize; i += 1)
      expect(cache.checkAndAdd(nonce(i), t0)).toBe(true);
    expect(cache.size).toBe(EGRESS.nonceCacheSize);
    // The oldest was evicted to make room; the newest is still remembered.
    expect(cache.checkAndAdd(nonce(0), t0)).toBe(true);
    expect(cache.checkAndAdd(nonce(EGRESS.nonceCacheSize), t0)).toBe(false);
    expect(cache.size).toBe(EGRESS.nonceCacheSize);

    // Under capacity, a 59-s-old nonce is still a replay; a 60-s-old one has expired.
    const small = new NonceCache();
    small.checkAndAdd('a'.repeat(32), t0);
    expect(small.checkAndAdd('a'.repeat(32), t0 + 59_000)).toBe(false);
    expect(small.checkAndAdd('a'.repeat(32), t0 + 60_000)).toBe(true);
  });

  it('prunes expired entries as time passes', () => {
    const cache = new NonceCache(10, 1000);
    cache.checkAndAdd(nonce(1), 0);
    cache.checkAndAdd(nonce(2), 500);
    cache.checkAndAdd(nonce(3), 1200); // nonce(1) expired and pruned
    expect(cache.size).toBe(2);
    expect(cache.checkAndAdd(nonce(2), 1400)).toBe(false);
    expect(cache.checkAndAdd(nonce(1), 1400)).toBe(true);
  });

  it('a capacity of zero still stores the newest nonce', () => {
    const cache = new NonceCache(0, 1000);
    expect(cache.checkAndAdd(nonce(1), 0)).toBe(true);
    expect(cache.size).toBe(1);
  });
});
