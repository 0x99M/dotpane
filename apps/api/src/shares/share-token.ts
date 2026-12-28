// A read-only link's token (FR-17, SEC-29): the share id's 32 hex digits, then the first 22
// characters (132 bits) of HMAC-SHA256(AUTH_COOKIE_SECRET, "dotpane-share-v1:" + id) in base64url.
// Nothing secret is stored: the api recomputes the MAC to show the owner their link, and checks
// it in constant time before any database lookup. A new link is a new id.
import { hmacSign, timingSafeEqualHex } from '@dotpane/crypto';
import { ShareTokenSchema } from '@dotpane/shared';
import type { PipeTransform } from '@nestjs/common';

import { notFound } from '../http/params.ts';

const MAC_CHARS = 22;

function mac(hex: string, secret: Buffer): string {
  return Buffer.from(hmacSign(secret, `dotpane-share-v1:${hex}`), 'hex')
    .toString('base64url')
    .slice(0, MAC_CHARS);
}

export function shareToken(id: string, secret: Buffer): string {
  const hex = id.replaceAll('-', '').toLowerCase();
  return `${hex}${mac(hex, secret)}`;
}

/** The share id a token names, or undefined if the token is malformed or its MAC is wrong. */
export function shareIdFromToken(token: string, secret: Buffer): string | undefined {
  if (!ShareTokenSchema.safeParse(token).success) return undefined;
  const hex = token.slice(0, 32);
  // Constant time, compared as the hex of the characters (both are 22 ASCII characters).
  const asHex = (text: string) => Buffer.from(text, 'utf8').toString('hex');
  if (!timingSafeEqualHex(asHex(token.slice(32)), asHex(mac(hex, secret)))) return undefined;
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

/**
 * A link's token in an address (OQ-116, screen 20): one that isn't the right shape answers as a
 * link that doesn't exist, like every other bad link, and before anything is looked up.
 */
export class ShareTokenPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    if (typeof value !== 'string' || !ShareTokenSchema.safeParse(value).success) throw notFound();
    return value;
  }
}
