// TDD §9.2 steps 2–4 (SEC-14). Step 1 (size) is enforced by the HTTP layer before the body is
// read, and step 5 (schema) runs after this. Reject at the first failure; the reason is logged,
// never returned.
import { verifyEgressSignature } from '@dotpane/crypto';
import { EGRESS } from '@dotpane/shared';

import type { NonceCache } from './nonce-cache.ts';

export type RejectReason =
  'headers_missing' | 'headers_malformed' | 'ts_stale' | 'sig_invalid' | 'nonce_replay';

export type Verdict = { ok: true } | { ok: false; reason: RejectReason };

type HeaderValue = string | string[] | undefined;

const TS = /^\d{1,16}$/;
const NONCE = /^[0-9a-f]{32}$/;
const SIG = /^[0-9a-f]{64}$/;

function single(value: HeaderValue): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function verifyRequest(input: {
  headers: Readonly<Record<string, HeaderValue>>;
  rawBody: Buffer;
  nowMs: number;
  secrets: readonly Buffer[];
  nonces: NonceCache;
}): Verdict {
  const { headers } = input;
  const ts = single(headers[EGRESS.headers.timestamp]);
  const nonce = single(headers[EGRESS.headers.nonce]);
  const sig = single(headers[EGRESS.headers.signature]);
  if (ts === undefined || nonce === undefined || sig === undefined)
    return { ok: false, reason: 'headers_missing' };
  if (!TS.test(ts) || !NONCE.test(nonce) || !SIG.test(sig))
    return { ok: false, reason: 'headers_malformed' };

  if (Math.abs(input.nowMs - Number(ts)) > EGRESS.maxClockSkewMs)
    return { ok: false, reason: 'ts_stale' };

  const valid = verifyEgressSignature({
    secrets: input.secrets,
    timestamp: ts,
    nonce,
    body: input.rawBody,
    signature: sig,
  });
  if (!valid) return { ok: false, reason: 'sig_invalid' };

  // Only a correctly signed nonce is remembered, so unsigned traffic cannot fill the cache.
  if (!input.nonces.checkAndAdd(nonce, input.nowMs)) return { ok: false, reason: 'nonce_replay' };
  return { ok: true };
}
