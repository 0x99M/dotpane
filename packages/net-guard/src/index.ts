// SSRF protection (SEC-01, TDD §8.2 step 3–4, §9.3). Used by the api (pre-checks) and by egress
// (authoritative). Pure functions; DNS resolution itself is done by the caller.
import { HOST_PATTERN_MESSAGES, PROXY, hostPatternError } from '@dotpane/shared';
import ipaddr from 'ipaddr.js';
import { domainToASCII, domainToUnicode } from 'node:url';
import { getPublicSuffix } from 'tldts';

export type NetGuardErrorCode =
  'PROXY_URL_INVALID' | 'PROXY_HOST_NOT_ALLOWED' | 'PROXY_BLOCKED_ADDRESS' | 'PROXY_DNS_FAILED';

export class NetGuardError extends Error {
  readonly code: NetGuardErrorCode;
  /** Machine-readable reason, safe to log (never contains secrets: URLs are not echoed). */
  readonly reason: string;
  /** The offending resolved address, for PROXY_BLOCKED_ADDRESS. */
  readonly address: string | undefined;

  constructor(code: NetGuardErrorCode, reason: string, address?: string) {
    super(`${code}: ${reason}`);
    this.name = 'NetGuardError';
    this.code = code;
    this.reason = reason;
    this.address = address;
  }
}

// ---------------------------------------------------------------------------------------------
// Addresses. An explicit block list (SEC-01's minimum matrix) is checked first, then anything
// ipaddr.js does not classify as `unicast` is blocked too (TEST-PLAN §7 R-03).

type V4 = ipaddr.IPv4;
type V6 = ipaddr.IPv6;

const V4_BLOCKED = (
  [
    ['0.0.0.0/8', 'unspecified'],
    ['10.0.0.0/8', 'private'],
    ['100.64.0.0/10', 'carrierGradeNat'],
    ['127.0.0.0/8', 'loopback'],
    ['169.254.0.0/16', 'linkLocal'],
    ['172.16.0.0/12', 'private'],
    ['192.0.0.0/24', 'reserved'],
    ['192.0.2.0/24', 'documentation'],
    ['192.88.99.0/24', 'reserved'],
    ['192.168.0.0/16', 'private'],
    ['198.18.0.0/15', 'benchmarking'],
    ['198.51.100.0/24', 'documentation'],
    ['203.0.113.0/24', 'documentation'],
    ['224.0.0.0/4', 'multicast'],
    ['240.0.0.0/4', 'reserved'],
    ['255.255.255.255/32', 'broadcast'],
  ] as const
).map(([cidr, reason]) => ({ range: ipaddr.IPv4.parseCIDR(cidr), reason }));

/** Prefixes whose last 32 bits (or bits 16–48 for 6to4) embed an IPv4 address. */
type Embedding = 'low32' | 'sixToFour' | null;

const V6_BLOCKED = (
  [
    ['::/128', 'unspecified', null],
    ['::1/128', 'loopback', null],
    ['::ffff:0:0/96', 'ipv4Mapped', 'low32'],
    ['::/96', 'ipv4Compatible', 'low32'],
    ['64:ff9b::/96', 'nat64', 'low32'],
    ['64:ff9b:1::/48', 'nat64Local', null],
    ['100::/64', 'discard', null],
    ['2001::/32', 'teredo', null],
    ['2001:db8::/32', 'documentation', null],
    ['2002::/16', 'sixToFour', 'sixToFour'],
    ['fc00::/7', 'uniqueLocal', null],
    ['fe80::/10', 'linkLocal', null],
    ['fec0::/10', 'siteLocal', null],
    ['ff00::/8', 'multicast', null],
  ] as const satisfies readonly (readonly [string, string, Embedding])[]
).map(([cidr, reason, embedding]) => ({ range: ipaddr.IPv6.parseCIDR(cidr), reason, embedding }));

function classifyV4(address: V4): string {
  for (const { range, reason } of V4_BLOCKED) if (address.match(range)) return reason;
  const range = address.range();
  return range === 'unicast' ? 'public' : range;
}

function embeddedV4(address: V6, embedding: Exclude<Embedding, null>): V4 {
  // An IPv6 address always has exactly eight 16-bit parts.
  const p = address.parts as [number, number, number, number, number, number, number, number];
  const [hi, lo] = embedding === 'low32' ? [p[6], p[7]] : [p[1], p[2]];
  return new ipaddr.IPv4([hi >> 8, hi & 0xff, lo >> 8, lo & 0xff]);
}

function classifyV6(address: V6): string {
  for (const { range, reason, embedding } of V6_BLOCKED) {
    if (!address.match(range)) continue;
    // OQ-42: always blocked; the embedded address is only added to the reason for diagnosis.
    if (embedding === null) return reason;
    const inner = classifyV4(embeddedV4(address, embedding));
    return inner === 'public' ? reason : `${reason}:${inner}`;
  }
  const range = address.range();
  return range === 'unicast' ? 'public' : range;
}

/**
 * 'public' or the reason the address is blocked. Accepts only canonical forms (what DNS returns):
 * dotted-quad IPv4 and RFC 4291 IPv6. Anything else is 'invalid' (never public).
 */
export function classifyIp(ip: string): string {
  try {
    if (ipaddr.IPv4.isValidFourPartDecimal(ip)) return classifyV4(ipaddr.IPv4.parse(ip));
    if (ipaddr.IPv6.isValid(ip)) return classifyV6(ipaddr.IPv6.parse(ip));
  } catch {
    // fall through
  }
  return 'invalid';
}

/** SEC-01 / TDD §9.3 step 3: every resolved address must be public. */
export function assertPublicAddresses(addresses: readonly string[]): void {
  if (addresses.length === 0) throw new NetGuardError('PROXY_DNS_FAILED', 'no_addresses');
  for (const address of addresses) {
    const result = classifyIp(address);
    if (result !== 'public') throw new NetGuardError('PROXY_BLOCKED_ADDRESS', result, address);
  }
}

// ---------------------------------------------------------------------------------------------
// Hosts and URLs.

/** Lowercase, punycode (IDNA), one trailing dot removed. Idempotent. */
export function normalizeHost(host: string): string {
  const lower = host.toLowerCase();
  const ascii = domainToASCII(lower);
  const result = ascii === '' ? lower : ascii;
  return result.endsWith('.') ? result.slice(0, -1) : result;
}

export interface AllowedUrl {
  /** The parsed URL with its hostname normalised; use this (not the input) for the request. */
  url: URL;
  host: string;
}

// Control characters are the point of this check (TC-NG-049).
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u0020\u007f\\]/;

function invalid(reason: string): never {
  throw new NetGuardError('PROXY_URL_INVALID', reason);
}

/**
 * TDD §8.2 step 3: https only, no userinfo, port empty or 443, no IP literal, internal names
 * rejected, punycode-normalised, ≤ 2048 characters. Throws NetGuardError(PROXY_URL_INVALID).
 */
export function parseAllowedUrl(input: string): AllowedUrl {
  if (input.length > PROXY.maxUrlLength) invalid('too_long');
  // WHATWG URL parsing silently strips tabs/newlines and treats "\" as "/". Refuse instead,
  // so the host we check is always the host the caller wrote (TC-NG-049).
  if (UNSAFE_CHARS.test(input)) invalid('unsafe_characters');

  // Any "@" in the authority means userinfo, even if the parser would drop an empty one.
  const schemeEnd = input.indexOf('://');
  if (schemeEnd !== -1) {
    const rest = input.slice(schemeEnd + 3);
    const end = rest.search(/[/?#]/);
    if ((end === -1 ? rest : rest.slice(0, end)).includes('@')) invalid('userinfo');
  }

  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return invalid('unparsable');
  }
  if (url.protocol !== 'https:') invalid('scheme');
  if (url.username !== '' || url.password !== '') invalid('userinfo');
  if (url.port !== '') invalid('port'); // the parser already turned :443 into ''

  // WHATWG has normalised decimal/hex/octal/short IPv4 forms to dotted-quad by now.
  const raw = url.hostname;
  if (raw.startsWith('[') || ipaddr.isValid(raw)) invalid('ip_literal');

  const host = normalizeHost(raw);
  const error = hostPatternError(host, { allowWildcard: false });
  if (error !== null) invalid(`host_${error}`);
  if (!isValidPunycode(host)) invalid('host_invalid_idn');

  url.hostname = host;
  return { url, host };
}

/**
 * Punycode labels must decode to something else and re-encode to exactly themselves. How lenient
 * the URL parser is with invalid "xn--" labels differs between Node releases, so the check is
 * explicit and fails closed on every version.
 */
function isValidPunycode(host: string): boolean {
  if (!host.split('.').some((label) => label.startsWith('xn--'))) return true;
  const unicode = domainToUnicode(host);
  return unicode !== '' && unicode !== host && domainToASCII(unicode) === host;
}

/** TDD §7: exact match, or one leading "*." label matching exactly one label. Case-insensitive. */
export function isHostAllowed(host: string, patterns: readonly string[]): boolean {
  const h = normalizeHost(host);
  return patterns.some((pattern) => {
    const p = pattern.toLowerCase();
    if (!p.startsWith('*.')) return h === p;
    const base = p.slice(2);
    if (!h.endsWith(`.${base}`)) return false;
    const label = h.slice(0, h.length - base.length - 1);
    return label.length > 0 && !label.includes('.');
  });
}

/** OQ-46/56: true when `domain` is itself a public suffix (ICANN or private, e.g. github.io). */
export function isPublicSuffix(domain: string): boolean {
  return getPublicSuffix(domain, { allowPrivateDomains: true }) === domain;
}

/** Human-readable message for a host rule reason (`host_<rule>`), for API error details. */
export function describeUrlReason(reason: string): string {
  const rule = reason.startsWith('host_') ? reason.slice(5) : '';
  return rule in HOST_PATTERN_MESSAGES
    ? HOST_PATTERN_MESSAGES[rule as keyof typeof HOST_PATTERN_MESSAGES]
    : reason.replaceAll('_', ' ');
}
