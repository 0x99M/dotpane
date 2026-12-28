// FR-17, SEC-29: a link's token names its share only with the right MAC, checked before any lookup.
import { describe, expect, it } from 'vitest';

import { shareIdFromToken, shareToken } from './share-token.ts';

const SECRET = Buffer.alloc(32, 3);
const ID = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

describe('share tokens (SEC-29)', () => {
  it('a token gives back its share id, and only under the key that made it', () => {
    const token = shareToken(ID, SECRET);
    expect(token).toMatch(/^[0-9a-f]{32}[A-Za-z0-9_-]{22}$/u);
    expect(shareIdFromToken(token, SECRET)).toBe(ID);
    expect(shareToken(ID.toUpperCase(), SECRET)).toBe(token);
    expect(shareIdFromToken(token, Buffer.alloc(32, 4))).toBeUndefined();
    expect(shareIdFromToken(`${token.slice(0, 32)}${'A'.repeat(22)}`, SECRET)).toBeUndefined();
  });

  it('a malformed token names nothing', () => {
    const token = shareToken(ID, SECRET);
    for (const bad of [
      '',
      token.slice(0, -1),
      `${token}A`,
      token.toUpperCase(),
      `${token.slice(0, 53)}=`,
      ID,
    ])
      expect(shareIdFromToken(bad, SECRET), bad).toBeUndefined();
  });
});
