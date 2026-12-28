// TEST-PLAN §3.4 security cases (TC-CR-001…005, 007, 008). Written before the implementation.
import { describe, expect, it } from 'vitest';

import {
  CryptoError,
  decryptSecret,
  encryptSecret,
  generateDataKey,
  hmacSign,
  hmacVerify,
  scrubBytes,
  scrubSecrets,
  secretAad,
  timingSafeEqualHex,
} from './index.ts';

const TS = 'dp_test_secret_value_7f3a9c2e';
// Synthetic, low-entropy UUIDs (a high-entropy literal next to "secret" trips gitleaks).
const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const userId = id(1);
const secretId = id(2);
const other = id(3);

function decryptError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

describe('envelope encryption (SEC-16)', () => {
  it.each([
    ['1 byte', 'x'],
    ['8 KB', 'k'.repeat(8192)],
    ['unicode', 'pässwörd-🔑-ключ'],
    ['NUL bytes', 'a\u0000b\u0000c'],
    ['the test secret', TS],
  ])('TC-CR-001 round trips %s', (_label, value) => {
    const dek = generateDataKey();
    const sealed = encryptSecret({ dek, plaintext: value, userId, secretId });
    expect(decryptSecret({ dek, ...sealed, userId, secretId })).toBe(value);
  });

  it('TC-CR-002 AAD is bound to the user', () => {
    const dek = generateDataKey();
    const sealed = encryptSecret({ dek, plaintext: TS, userId, secretId });
    const error = decryptError(() => decryptSecret({ dek, ...sealed, userId: other, secretId }));
    expect(error).toBeInstanceOf(CryptoError);
    expect(String(error)).not.toContain(TS);
  });

  it('TC-CR-003 AAD is bound to the row', () => {
    const dek = generateDataKey();
    const sealed = encryptSecret({ dek, plaintext: TS, userId, secretId });
    expect(
      decryptError(() => decryptSecret({ dek, ...sealed, userId, secretId: other })),
    ).toBeInstanceOf(CryptoError);
    expect(secretAad(userId, secretId)).toBe(`dotpane:secret:v1:${userId}:${secretId}`);
  });

  it('TC-CR-004 any bit flip in ciphertext, tag or IV, or a truncated tag, fails', () => {
    const dek = generateDataKey();
    const sealed = encryptSecret({ dek, plaintext: TS, userId, secretId });
    const flip = (b: Buffer, i: number) => {
      const c = Buffer.from(b);
      c[i] = (c[i] ?? 0) ^ 0x01;
      return c;
    };
    for (const field of ['ciphertext', 'authTag', 'iv'] as const) {
      for (let i = 0; i < sealed[field].length; i += 1) {
        const tampered = { ...sealed, [field]: flip(sealed[field], i) };
        expect(
          decryptError(() => decryptSecret({ dek, ...tampered, userId, secretId })),
          `${field}[${i}]`,
        ).toBeInstanceOf(CryptoError);
      }
    }
    const short = { ...sealed, authTag: sealed.authTag.subarray(0, 12) };
    expect(decryptError(() => decryptSecret({ dek, ...short, userId, secretId }))).toBeInstanceOf(
      CryptoError,
    );
    const wrongKey = generateDataKey();
    expect(
      decryptError(() => decryptSecret({ dek: wrongKey, ...sealed, userId, secretId })),
    ).toBeInstanceOf(CryptoError);
  });

  it('TC-CR-005 IVs are 12 random bytes, tags 16 bytes, never repeated (10,000 encryptions)', () => {
    const dek = generateDataKey();
    const ivs = new Set<string>();
    for (let i = 0; i < 10_000; i += 1) {
      const { iv, authTag } = encryptSecret({ dek, plaintext: 'v', userId, secretId });
      expect(iv.length).toBe(12);
      expect(authTag.length).toBe(16);
      ivs.add(iv.toString('hex'));
    }
    expect(ivs.size).toBe(10_000);
  });

  it('rejects data keys that are not 32 bytes', () => {
    expect(
      decryptError(() =>
        encryptSecret({ dek: Buffer.alloc(16), plaintext: 'v', userId, secretId }),
      ),
    ).toBeInstanceOf(CryptoError);
  });
});

describe('HMAC (SEC-14)', () => {
  // RFC 4231 test cases 1, 2 and 7 (HMAC-SHA-256).
  it.each([
    [
      '0b'.repeat(20),
      Buffer.from('Hi There'),
      'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7',
    ],
    [
      Buffer.from('Jefe').toString('hex'),
      Buffer.from('what do ya want for nothing?'),
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    ],
    [
      'aa'.repeat(131),
      Buffer.from(
        'This is a test using a larger than block-size key and a larger than block-size data. The key needs to be hashed before being used by the HMAC algorithm.',
      ),
      '9b09ffa71b942fcb27635fbcd5b0e944bfdc63644f0713938a7f51535c3a35e2',
    ],
  ])('TC-CR-007 matches RFC 4231 vector (key %s…)', (keyHex, message, expected) => {
    const key = Buffer.from(keyHex, 'hex');
    expect(hmacSign(key, message)).toBe(expected);
    expect(hmacVerify(key, message, expected)).toBe(true);
  });

  it('TC-CR-007 verify rejects wrong, wrong-length and non-hex signatures without throwing', () => {
    const key = Buffer.from('k'.repeat(32));
    const sig = hmacSign(key, 'm');
    expect(hmacVerify(key, 'm', sig.replace(/.$/, sig.endsWith('0') ? '1' : '0'))).toBe(false);
    expect(hmacVerify(key, 'm', sig.slice(0, -2))).toBe(false);
    expect(hmacVerify(key, 'm', 'zz'.repeat(32))).toBe(false);
    expect(hmacVerify(key, 'm', '')).toBe(false);
  });

  it('TC-EG-014 timingSafeEqualHex handles equal, unequal, different-length and non-hex input', () => {
    expect(timingSafeEqualHex('abcd', 'ABCD')).toBe(true);
    expect(timingSafeEqualHex('abcd', 'abce')).toBe(false);
    expect(timingSafeEqualHex('abcd', 'abcdef')).toBe(false);
    expect(timingSafeEqualHex('zzzz', 'zzzz')).toBe(false);
    expect(timingSafeEqualHex('abc', 'abc')).toBe(false); // odd length is not hex bytes
  });
});

describe('scrubbing (SEC-04, OQ-47)', () => {
  const R = '[redacted]';

  it('TC-CR-008 replaces raw, percent-encoded, form-encoded, base64 and base64url forms', () => {
    const value = 'tok en/with+chars?=&é';
    const forms = [
      value,
      encodeURIComponent(value),
      encodeURIComponent(value).replaceAll('%20', '+'),
      Buffer.from(value).toString('base64'),
      Buffer.from(value).toString('base64url'),
    ];
    for (const form of forms) {
      const out = scrubSecrets(`before ${form} after ${form}`, [value]);
      expect(out, form).toBe(`before ${R} after ${R}`);
    }
  });

  it('TC-CR-008 replaces lower-case percent-encoding and JSON-escaped forms too (LR-48)', () => {
    const secret = 'ab/c"d\\e f+g==';
    const lower = encodeURIComponent(secret).replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
    const json = JSON.stringify(secret).slice(1, -1);
    for (const form of [lower, lower.replaceAll('%20', '+'), json, json.replaceAll('/', '\\/')])
      expect(scrubSecrets(`echo:${form}:end`, [secret]), form).toBe(`echo:${R}:end`);
    const body = Buffer.from(JSON.stringify({ args: { token: secret } }));
    expect(scrubBytes(body, [secret]).toString()).not.toContain(json);
  });

  it('TC-CR-008 replaces the longest value first when one secret contains another', () => {
    const short = 'abcdefgh';
    const long = 'abcdefgh-ijklmnop';
    expect(scrubSecrets(`x ${long} y ${short} z`, [short, long])).toBe(`x ${R} y ${R} z`);
  });

  it('TC-CR-008 treats regex metacharacters literally', () => {
    const value = '.*+?^${}()|[]\\abc';
    expect(scrubSecrets(`a${value}b and aXYZb`, [value])).toBe(`a${R}b and aXYZb`);
  });

  it('TC-CR-008 leaves values shorter than 8 characters alone (TDD §8.2 step 11)', () => {
    expect(scrubSecrets('abc1234 stays', ['abc1234'])).toBe('abc1234 stays');
    expect(scrubSecrets('abcd1234 goes', ['abcd1234'])).toBe(`${R} goes`);
  });

  it('TC-CR-008 scrubs inside larger strings and JSON', () => {
    const json = JSON.stringify({ echoed: `Bearer ${TS}`, url: `https://x/?t=${TS}` });
    expect(scrubSecrets(json, [TS])).not.toContain(TS);
  });

  it('scrubBytes does the same on binary bodies (OQ-47)', () => {
    const body = Buffer.concat([
      Buffer.from([0, 1, 2]),
      Buffer.from(TS),
      Buffer.from([255]),
      Buffer.from(Buffer.from(TS).toString('base64')),
    ]);
    const out = scrubBytes(body, [TS]);
    expect(out.includes(Buffer.from(TS))).toBe(false);
    expect(out.includes(Buffer.from(Buffer.from(TS).toString('base64')))).toBe(false);
    expect([...out.subarray(0, 3)]).toEqual([0, 1, 2]);
    expect(scrubBytes(Buffer.from('nothing here'), [TS]).toString()).toBe('nothing here');
  });
});
