// The exact response headers for the runtime files (TDD §6.2, SEC-07; TC-HDR-001/002).
import { getPublicSuffix } from 'tldts';
import { hostPatternError, MANIFEST } from '@dotpane/shared';

/**
 * SEC-27: the hosts a frame may connect to directly, from its URL's `net` (the pane's manifest
 * `network`, put there by the app): every entry must pass the manifest's own host rules. Absent
 * or empty: none. Anything invalid: undefined (the request is refused).
 */
export function connectHosts(net: unknown): string[] | undefined {
  if (net === undefined || net === '') return [];
  if (typeof net !== 'string') return undefined;
  const hosts = net.split(',');
  if (hosts.length > MANIFEST.maxNetworkEntries) return undefined;
  const isPublicSuffix = (d: string) => getPublicSuffix(d, { allowPrivateDomains: true }) === d;
  for (const h of hosts)
    if (hostPatternError(h, { allowWildcard: true, isPublicSuffix }) !== null) return undefined;
  return [...new Set(hosts)];
}

/** SEC-32: where a frame may load pictures from. */
export type Pictures = 'declared' | 'any';

/**
 * SEC-32: `pic=net` on frame.html keeps pictures to `data:`, `blob:` and the hosts in `net`: the app
 * asks for it for a pane whose code someone else wrote. Absent: any https address, as before.
 * Anything else, a repeated `pic` included: undefined (the request is refused).
 */
export function picturesFrom(pic: unknown): Pictures | undefined {
  if (pic === undefined) return 'any';
  return pic === 'net' ? 'declared' : undefined;
}

/** What may be above a frame: the app alone, or the public site above the app (OQ-147). */
export type Ancestors = 'app' | 'site';

/**
 * OQ-147: `in=site` on frame.html lets the frame run in the app's wall window while that page is
 * itself shown inside the public site. It is answered only for a frame of the public canvas: no
 * hosts at all, pictures from nowhere else (`pic=net`) and the strict script rules, and only
 * where the site's origin is configured. Absent: the app alone, as before. Anything else, a
 * repeated `in` included: undefined (the request is refused).
 */
export function ancestorsFrom(
  from: unknown,
  frame: { connect: readonly string[]; pictures: Pictures; rules: number },
  siteOrigin: string | undefined,
): Ancestors | undefined {
  if (from === undefined) return 'app';
  if (from !== 'site' || siteOrigin === undefined) return undefined;
  const wallFrame =
    frame.connect.length === 0 &&
    frame.pictures === 'declared' &&
    frame.rules >= STRICT_SCRIPTS_FROM_RULES;
  return wallFrame ? 'site' : undefined;
}

/**
 * LR-13 (OQ-114): from header rules 3, a frame for a pane someone else wrote (`pic=net`) also
 * runs no inline script and nothing from the CDN: its code runs through eval (the SDK's strict
 * mode), and no child frame it makes can run script, so none can open a WebRTC connection.
 */
export const STRICT_SCRIPTS_FROM_RULES = 3;

export function runtimeCsp(
  appOrigin: string,
  usercontentOrigin: string,
  connect: readonly string[] = [],
  pictures: Pictures = 'any',
  rules: number = STRICT_SCRIPTS_FROM_RULES,
  siteOrigin?: string,
): string {
  const hosts = connect.map((h) => `https://${h}`).join(' ');
  const strict = pictures === 'declared' && rules >= STRICT_SCRIPTS_FROM_RULES;
  return [
    "default-src 'none'",
    strict
      ? `script-src ${usercontentOrigin} 'unsafe-eval'`
      : `script-src ${usercontentOrigin} 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net`,
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com data:',
    pictures === 'any' ? 'img-src data: blob: https:' : `img-src data: blob: ${hosts}`.trimEnd(),
    'media-src data: blob:',
    connect.length === 0 ? "connect-src 'none'" : `connect-src ${hosts}`,
    "frame-src 'none'",
    "worker-src 'none'",
    "child-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    // OQ-147: a browser holds every page above the frame to this, so the site is named too.
    siteOrigin === undefined
      ? `frame-ancestors ${appOrigin}`
      : `frame-ancestors ${appOrigin} ${siteOrigin}`,
  ].join('; ');
}

export const PERMISSIONS_POLICY =
  'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=()';

/**
 * Headers on frame.html and sdk.js. `connect` widens frame.html's `connect-src` (SEC-27), and
 * `pictures` narrows its `img-src` to the same hosts (SEC-32) and, under rules 3, its
 * `script-src` (LR-13); `siteOrigin` adds the public site to `frame-ancestors`, for a frame of
 * the public canvas asked for with `in=site` (OQ-147); nothing else ever changes. `rules` is the
 * build's header rules (LR-55).
 */
export function runtimeHeaders(
  appOrigin: string,
  usercontentOrigin: string,
  connect: readonly string[] = [],
  pictures: Pictures = 'any',
  rules: number = STRICT_SCRIPTS_FROM_RULES,
  siteOrigin?: string,
) {
  return {
    'content-security-policy': runtimeCsp(
      appOrigin,
      usercontentOrigin,
      connect,
      pictures,
      rules,
      siteOrigin,
    ),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cross-origin-resource-policy': 'cross-origin',
    'cache-control': 'public, max-age=31536000, immutable',
    'permissions-policy': PERMISSIONS_POLICY,
  } as const;
}

/** Every other response (404, 405, health): nothing to run, nothing to cache. */
export const OTHER_HEADERS = {
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
} as const;
