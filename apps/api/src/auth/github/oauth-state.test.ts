import { hmacSign } from '@dotpane/crypto';
import { describe, expect, it } from 'vitest';

import { newOAuthState, openOAuthState, sealOAuthState, stateMatches } from './oauth-state.ts';

const key = Buffer.alloc(32, 7);
const now = new Date('2026-11-07T12:00:00Z');

describe('GitHub OAuth state cookie (OQ-09)', () => {
  it('round-trips state and verifier, both 43-char base64url', () => {
    const state = newOAuthState();
    expect(state.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(state.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(state.state).not.toBe(state.verifier);
    expect(openOAuthState(key, sealOAuthState(key, state, now), now)).toEqual(state);
  });

  it('rejects expiry (10 minutes), tampering, another key and junk', () => {
    const state = newOAuthState();
    const sealed = sealOAuthState(key, state, now);
    expect(openOAuthState(key, sealed, new Date(now.getTime() + 599_000))).toEqual(state);
    expect(openOAuthState(key, sealed, new Date(now.getTime() + 600_000))).toBeUndefined();
    const [payload = '', sig = ''] = sealed.split('.');
    const forged = Buffer.from(
      JSON.stringify({ s: state.state, v: 'attacker', e: now.getTime() + 1e6 }),
    ).toString('base64url');
    expect(openOAuthState(key, `${forged}.${sig}`, now)).toBeUndefined();
    expect(
      openOAuthState(key, `${payload}.${sig.replace(/^./, (c) => (c === '0' ? '1' : '0'))}`, now),
    ).toBeUndefined();
    expect(openOAuthState(Buffer.alloc(32, 8), sealed, now)).toBeUndefined();
    for (const junk of [
      undefined,
      '',
      '.',
      'abc',
      `${payload}.`,
      `${payload}.zz`,
      'x'.repeat(2000),
    ])
      expect(openOAuthState(key, junk, now)).toBeUndefined();
  });

  it('rejects well-signed payloads of the wrong shape', () => {
    const signed = (raw: string) => {
      const payload = Buffer.from(raw).toString('base64url');
      return `${payload}.${hmacSign(key, `dp_oauth:${payload}`)}`;
    };
    const later = now.getTime() + 60_000;
    expect(openOAuthState(key, signed(JSON.stringify({ s: 'a', v: 'b', e: later })), now)).toEqual({
      state: 'a',
      verifier: 'b',
    });
    for (const raw of [
      'not json',
      'null',
      '"string"',
      JSON.stringify({ s: 1, v: 'b', e: later }),
      JSON.stringify({ s: 'a', v: null, e: later }),
      JSON.stringify({ s: 'a', v: 'b', e: String(later) }),
    ])
      expect(openOAuthState(key, signed(raw), now), raw).toBeUndefined();
  });

  it('compares the returned state in constant time and type-checks it', () => {
    expect(stateMatches('abc', 'abc')).toBe(true);
    expect(stateMatches('abc', 'abd')).toBe(false);
    expect(stateMatches('abc', undefined)).toBe(false);
    expect(stateMatches('abc', ['abc'])).toBe(false);
    expect(stateMatches('abc', 'a'.repeat(300))).toBe(false);
  });
});
