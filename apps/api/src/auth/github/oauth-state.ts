// The GitHub OAuth state and PKCE verifier live in one short-lived cookie, HMAC-signed with
// AUTH_COOKIE_SECRET (TDD §5.2, OQ-09). A missing, tampered or expired cookie fails the callback
// before any token exchange (TC-AU-011, TC-AU-012).
import { hmacSign, hmacVerify, randomToken, timingSafeEqualHex, sha256Hex } from '@dotpane/crypto';

export const OAUTH_COOKIE = 'dp_oauth';
export const OAUTH_COOKIE_TTL_SECONDS = 600;

export interface OAuthState {
  state: string;
  verifier: string;
}

export function newOAuthState(): OAuthState {
  return { state: randomToken(32), verifier: randomToken(32) };
}

export function sealOAuthState(key: Buffer, value: OAuthState, now: Date): string {
  const payload = Buffer.from(
    JSON.stringify({
      s: value.state,
      v: value.verifier,
      e: now.getTime() + OAUTH_COOKIE_TTL_SECONDS * 1000,
    }),
  ).toString('base64url');
  return `${payload}.${hmacSign(key, `${OAUTH_COOKIE}:${payload}`)}`;
}

/** The sealed state, if the signature is valid and it has not expired. */
export function openOAuthState(
  key: Buffer,
  sealed: string | undefined,
  now: Date,
): OAuthState | undefined {
  if (sealed === undefined || sealed.length > 1024) return undefined;
  const dot = sealed.indexOf('.');
  if (dot <= 0) return undefined;
  const payload = sealed.slice(0, dot);
  const signature = sealed.slice(dot + 1);
  if (
    !/^[0-9a-f]{64}$/.test(signature) ||
    !hmacVerify(key, `${OAUTH_COOKIE}:${payload}`, signature)
  )
    return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const { s, v, e } = parsed as { s?: unknown; v?: unknown; e?: unknown };
  if (typeof s !== 'string' || typeof v !== 'string' || typeof e !== 'number') return undefined;
  if (e <= now.getTime()) return undefined;
  return { state: s, verifier: v };
}

/** Constant-time comparison of the state echoed by GitHub with the cookie's. */
export function stateMatches(expected: string, actual: unknown): boolean {
  return (
    typeof actual === 'string' &&
    actual.length <= 256 &&
    timingSafeEqualHex(sha256Hex(expected), sha256Hex(actual))
  );
}
