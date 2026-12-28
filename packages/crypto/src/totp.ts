// Time-based one-time codes (RFC 6238 over RFC 4226, HMAC-SHA1, 30 s, 6 digits): the second
// thing an operator shows to open the review desk (SEC-36, TDD §5.14). The codes an authenticator
// app makes from the same secret. Node crypto is used here and nowhere outside this package.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TOTP = { stepSeconds: 30, digits: 6, secretBytes: 20 } as const;

/** RFC 4648 base32, upper case, no padding: what authenticator apps take. */
export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET.charAt((value << (5 - bits)) & 31);
  return out;
}

/** The bytes of a base32 text (any case, spaces and `=` padding ignored); undefined if it is not one. */
export function base32Decode(text: string): Buffer | undefined {
  const clean = text.replace(/[\s=]/gu, '').toUpperCase();
  if (clean === '' || !/^[A-Z2-7]+$/u.test(clean)) return undefined;
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of clean) {
    value = ((value << 5) | ALPHABET.indexOf(char)) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new secret for an authenticator app: 160 bits, as base32. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(TOTP.secretBytes));
}

/** What an authenticator app reads (as text or as a QR code) to add the secret. */
export function totpUri(issuer: string, account: string, secretBase32: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${String(TOTP.digits)}&period=${String(TOTP.stepSeconds)}`;
}

/** Which 30-second step a moment falls in. */
export function totpStep(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP.stepSeconds);
}

/** The code for one step (RFC 4226 §5.3: HMAC-SHA1 of the counter, dynamically truncated). */
export function totpCode(secret: Uint8Array, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = (mac.at(-1) ?? 0) & 0x0f;
  const number = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** TOTP.digits;
  return String(number).padStart(TOTP.digits, '0');
}

/**
 * The step a code belongs to, among the current one and `window` either side (clocks differ by
 * a little), or undefined when it is none of them. Every candidate is compared, each in constant
 * time, so how long this takes says nothing about which step matched or how close a guess was.
 */
export function verifyTotp(
  secret: Uint8Array,
  code: string,
  nowMs: number,
  window = 1,
): number | undefined {
  if (!/^[0-9]{6}$/u.test(code)) return undefined;
  const given = Buffer.from(code, 'utf8');
  const now = totpStep(nowMs);
  let matched: number | undefined;
  for (let step = now - window; step <= now + window; step += 1) {
    if (timingSafeEqual(given, Buffer.from(totpCode(secret, step), 'utf8'))) matched ??= step;
  }
  return matched;
}
