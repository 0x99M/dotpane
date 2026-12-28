import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode, utf8Length } from './bytes.ts';

describe('bytes', () => {
  it('base64 round-trips any bytes, including more than one chunk', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 100_000 }), (bytes) => {
        expect([...base64ToBytes(bytesToBase64(bytes))]).toEqual([...bytes]);
        expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
      }),
      { numRuns: 30 },
    );
  });

  it('utf8Length matches TextEncoder for any string, lone surrogates included', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (text) => {
        expect(utf8Length(text)).toBe(new TextEncoder().encode(text).length);
      }),
    );
    expect(utf8Length('\ud800')).toBe(3);
    expect(utf8Length('\ud800x')).toBe(4);
    expect(utf8Length('😀')).toBe(4);
    expect(utf8Decode(utf8Encode('héllo'))).toBe('héllo');
  });
});
