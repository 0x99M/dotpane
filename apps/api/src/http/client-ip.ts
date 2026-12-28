// Client IP for rate limits and audit (OQ-08, TC-AU-032). X-Forwarded-For is only honoured when
// the direct peer is on a private network (Railway's private network, or loopback in tests), and
// then the client is the entry `hops` places from the right: the one our own trusted proxy chain
// appended. Anything to its left is client-supplied and ignored.
import { isIP } from 'node:net';

const PRIVATE_PEER =
  /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|::1$|f[cd][0-9a-f]{2}:|fe80:|::ffff:(?:127|10)\.)/i;

export function clientIp(
  peer: string | undefined,
  forwardedFor: string | string[] | undefined,
  hops: number,
): string | null {
  const direct = peer !== undefined && isIP(peer) !== 0 ? peer : null;
  if (hops === 0 || direct === null || !PRIVATE_PEER.test(direct)) return direct;
  const header = Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor;
  if (header === undefined) return direct;
  const entries = header
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');
  const candidate = entries[entries.length - hops];
  return candidate !== undefined && isIP(candidate) !== 0 ? candidate : direct;
}
