// TEST-PLAN §3.4 unit cases (TC-CR-006, 009, 011) and the other primitives.
import { describe, expect, it } from 'vitest';

import {
  CryptoError,
  DekCache,
  LocalDevKeyProvider,
  generateDataKey,
  randomNonceHex,
  randomFromAlphabet,
  randomToken,
  sha256Hex,
  signEgressRequest,
  verifyEgressSignature,
} from './index.ts';

const KEK = 'a1'.repeat(32);

describe('data keys', () => {
  it('TC-CR-006 are 32 random bytes, all distinct (1,000)', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i += 1) {
      const k = generateDataKey();
      expect(k.length).toBe(32);
      seen.add(k.toString('hex'));
    }
    expect(seen.size).toBe(1000);
  });
});

describe('LocalDevKeyProvider (dev/test only)', () => {
  it('TC-CR-009 wraps and unwraps; the key id is stable and does not reveal the KEK', async () => {
    const p = new LocalDevKeyProvider({ kekHex: KEK, nodeEnv: 'test' });
    const dek = generateDataKey();
    const wrapped = await p.wrap(dek);
    expect(wrapped).toMatch(/^v1\./);
    expect((await p.unwrap(wrapped, p.keyId)).equals(dek)).toBe(true);
    expect(new LocalDevKeyProvider({ kekHex: KEK, nodeEnv: 'test' }).keyId).toBe(p.keyId);
    expect(p.keyId).not.toContain(KEK.slice(0, 16));
    expect(await p.health()).toBe(true);
  });

  it('TC-CR-009 a different LOCAL_KEK cannot unwrap', async () => {
    const a = new LocalDevKeyProvider({ kekHex: KEK, nodeEnv: 'test' });
    const b = new LocalDevKeyProvider({ kekHex: 'b2'.repeat(32), nodeEnv: 'test' });
    const wrapped = await a.wrap(generateDataKey());
    await expect(b.unwrap(wrapped, a.keyId)).rejects.toBeInstanceOf(CryptoError);
    await expect(a.unwrap('v1.garbage', a.keyId)).rejects.toBeInstanceOf(CryptoError);
    await expect(a.unwrap(wrapped, 'some-other-key')).rejects.toBeInstanceOf(CryptoError);
  });

  it('TC-CR-009 a tampered wrapped key under the right key id fails', async () => {
    const p = new LocalDevKeyProvider({ kekHex: KEK, nodeEnv: 'test' });
    const [v, iv, tag, ct] = (await p.wrap(generateDataKey())).split('.');
    const flipped = Buffer.from(ct ?? '', 'base64url');
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    await expect(
      p.unwrap([v, iv, tag, flipped.toString('base64url')].join('.'), p.keyId),
    ).rejects.toBeInstanceOf(CryptoError);
  });

  it('refuses production and malformed KEKs (SEC-10, defence in depth for TC-CFG-002)', () => {
    expect(() => new LocalDevKeyProvider({ kekHex: KEK, nodeEnv: 'production' })).toThrow(
      /production/,
    );
    expect(() => new LocalDevKeyProvider({ kekHex: 'abc', nodeEnv: 'test' })).toThrow(/64 hex/);
  });
});

describe('DEK cache (TDD §10.1)', () => {
  it('TC-CR-011 hits, expires after the TTL, and evicts least-recently-used beyond max', () => {
    let now = 0;
    const cache = new DekCache({ max: 3, ttlMs: 300_000, now: () => now });
    const k = (n: number) => Buffer.alloc(32, n);
    cache.set('u1', 'kid', k(1));
    expect(cache.get('u1', 'kid')?.equals(k(1))).toBe(true);
    expect(cache.get('u1', 'other-kid')).toBeUndefined();
    now = 300_001;
    expect(cache.get('u1', 'kid')).toBeUndefined();

    cache.set('a', 'kid', k(1));
    cache.set('b', 'kid', k(2));
    cache.set('c', 'kid', k(3));
    cache.get('a', 'kid'); // a is now most recent
    cache.set('d', 'kid', k(4)); // evicts b
    expect(cache.get('b', 'kid')).toBeUndefined();
    expect(cache.get('a', 'kid')).toBeDefined();
    expect(cache.size).toBe(3);
  });

  it('TC-CR-011 defaults to 1,000 entries and 5 minutes, and clear() wipes everything', () => {
    const cache = new DekCache();
    for (let i = 0; i < 1001; i += 1) cache.set(`u${i}`, 'kid', Buffer.alloc(32, 1));
    expect(cache.size).toBe(1000);
    expect(cache.get('u0', 'kid')).toBeUndefined();
    const kept = cache.get('u1000', 'kid');
    cache.clear();
    expect(cache.size).toBe(0);
    expect(kept?.every((b) => b === 0)).toBe(true);
  });

  it('TC-CR-011 invalidates one user and zero-fills evicted keys', () => {
    const cache = new DekCache({ max: 10, ttlMs: 1000, now: () => 0 });
    const key = Buffer.alloc(32, 7);
    cache.set('u1', 'kid', key);
    cache.delete('u1');
    expect(cache.get('u1', 'kid')).toBeUndefined();
    expect(key.every((b) => b === 0)).toBe(true);
  });
});

describe('other primitives', () => {
  it('random tokens and nonces have the right size and are distinct', () => {
    expect(Buffer.from(randomToken(32), 'base64url').length).toBe(32);
    expect(randomNonceHex()).toMatch(/^[0-9a-f]{32}$/);
    expect(randomNonceHex()).not.toBe(randomNonceHex());
  });

  it('sha256Hex matches a known vector', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('egress signatures follow TDD §9.1 and verify against current or previous secret', () => {
    const secret = Buffer.from('s'.repeat(32));
    const previous = Buffer.from('p'.repeat(32));
    const body = Buffer.from('{"a":1}');
    const sig = signEgressRequest({
      secret,
      timestamp: '1700000000000',
      nonce: 'ab'.repeat(16),
      body,
    });
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    const input = { timestamp: '1700000000000', nonce: 'ab'.repeat(16), body, signature: sig };
    expect(verifyEgressSignature({ ...input, secrets: [secret] })).toBe(true);
    expect(verifyEgressSignature({ ...input, secrets: [previous, secret] })).toBe(true);
    expect(verifyEgressSignature({ ...input, secrets: [previous] })).toBe(false);
    expect(
      verifyEgressSignature({ ...input, body: Buffer.from('{"a":2}'), secrets: [secret] }),
    ).toBe(false);
  });
});

describe('randomFromAlphabet (FR-15.5)', () => {
  it('draws only from the alphabet, every character, at the length asked', () => {
    const alphabet = 'ABC23';
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const s = randomFromAlphabet(alphabet, 16);
      expect(s).toMatch(/^[ABC23]{16}$/);
      for (const c of s) seen.add(c);
    }
    expect([...seen].sort().join('')).toBe('23ABC');
    expect(() => randomFromAlphabet('A', 4)).toThrow(RangeError);
  });
});
