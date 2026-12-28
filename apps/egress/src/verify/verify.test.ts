import { randomNonceHex, signEgressRequest } from '@dotpane/crypto';
import { EGRESS } from '@dotpane/shared';
import { describe, expect, it } from 'vitest';

import { NonceCache } from './nonce-cache.ts';
import { verifyRequest } from './verify.ts';

const H = EGRESS.headers;
const secret = Buffer.alloc(32, 7);
const previous = Buffer.alloc(32, 9);
const rawBody = Buffer.from('{"x":1}');
const now = 1_700_000_000_000;

function headers(over: Record<string, string | string[] | undefined> = {}, key = secret) {
  const ts = String(now);
  const nonce = randomNonceHex();
  return {
    [H.timestamp]: ts,
    [H.nonce]: nonce,
    [H.signature]: signEgressRequest({ secret: key, timestamp: ts, nonce, body: rawBody }),
    ...over,
  };
}
const run = (h: Record<string, string | string[] | undefined>, nonces = new NonceCache()) =>
  verifyRequest({ headers: h, rawBody, nowMs: now, secrets: [secret, previous], nonces });

describe('verifyRequest', () => {
  it('accepts the current and the previous secret', () => {
    expect(run(headers())).toEqual({ ok: true });
    expect(run(headers({}, previous))).toEqual({ ok: true });
  });

  it('rejects duplicated headers as missing', () => {
    const h = headers();
    expect(run({ ...h, [H.nonce]: [h[H.nonce], h[H.nonce]] })).toEqual({
      ok: false,
      reason: 'headers_missing',
    });
  });

  it('checks freshness before the signature and the signature before the nonce', () => {
    const nonces = new NonceCache();
    const h = headers();
    expect(run({ ...h, [H.timestamp]: String(now + 31_000) }, nonces).ok).toBe(false);
    expect(run({ ...h, [H.signature]: '0'.repeat(64) }, nonces)).toEqual({
      ok: false,
      reason: 'sig_invalid',
    });
    // Neither failure consumed the nonce.
    expect(run(h, nonces)).toEqual({ ok: true });
    expect(run(h, nonces)).toEqual({ ok: false, reason: 'nonce_replay' });
  });
});
