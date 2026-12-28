// The only place Node crypto is used directly (TDD §3, TC-STA-005).
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export function generateDataKey(): Buffer {
  return randomBytes(32);
}

/** URL-safe random token (sessions, magic links: 32 bytes = 256 bits, SEC-12). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/**
 * `length` characters drawn uniformly from `alphabet` with the CSPRNG (Marketplace keys, FR-15.5).
 * `randomInt` rejects out-of-range draws, so there is no modulo bias.
 */
export function randomFromAlphabet(alphabet: string, length: number): string {
  if (alphabet.length < 2 || alphabet.length > 256) throw new RangeError('alphabet size');
  let out = '';
  for (let i = 0; i < length; i += 1) out += alphabet.charAt(randomInt(alphabet.length));
  return out;
}

/** 16 random bytes as 32 hex chars (egress nonces, TDD §9.1). */
export function randomNonceHex(): string {
  return randomBytes(16).toString('hex');
}

/** SHA-256 in base64url, as PKCE's S256 code_challenge (RFC 7636 §4.2). */
export function sha256Base64Url(data: string): string {
  return createHash('sha256').update(data).digest('base64url');
}

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function hmacSign(key: Buffer, message: string | Buffer): string {
  return createHmac('sha256', key).update(message).digest('hex');
}

const HEX = /^(?:[0-9a-fA-F]{2})+$/;

/** Constant-time comparison of two byte buffers (key material). Never throws. */
export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Constant-time comparison of two hex strings. Never throws. */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (!HEX.test(a) || !HEX.test(b) || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export function hmacVerify(key: Buffer, message: string | Buffer, signatureHex: string): boolean {
  return timingSafeEqualHex(hmacSign(key, message), signatureHex);
}

/** TDD §9.1: HMAC-SHA256(secret, ts + "." + nonce + "." + sha256hex(rawBody)). */
export function signEgressRequest(input: {
  secret: Buffer;
  timestamp: string;
  nonce: string;
  body: Buffer;
}): string {
  return hmacSign(input.secret, `${input.timestamp}.${input.nonce}.${sha256Hex(input.body)}`);
}

/** Accepts the current or the previous secret (rotation, TDD §9.2 step 3). */
export function verifyEgressSignature(input: {
  secrets: readonly Buffer[];
  timestamp: string;
  nonce: string;
  body: Buffer;
  signature: string;
}): boolean {
  const message = `${input.timestamp}.${input.nonce}.${sha256Hex(input.body)}`;
  // Check every secret (no early exit) so timing doesn't reveal which one matched.
  return input.secrets.map((secret) => hmacVerify(secret, message, input.signature)).some(Boolean);
}
