// The web app's response headers (SEC-17). The CSP is built per request with a fresh nonce by
// the proxy (src/proxy.ts); Next.js reads the nonce back from the request's CSP header and puts
// it on every script it renders. The other headers are static and set in next.config.ts.

export interface CspOptions {
  /** Fresh per request, base64url, at least 128 bits. */
  nonce: string;
  usercontentOrigin: string;
  /** `next dev`: only `connect-src` is relaxed, for the hot-reload websocket (TC-HDR-005). */
  dev: boolean;
  /**
   * The one origin that may show this page inside its own (OQ-147): the public site, for the
   * wall window and no other page. Unset, as for every other page: nothing may frame it.
   */
  framedBy?: string | undefined;
}

/** The directives in SEC-17's order. */
export function cspDirectives({
  nonce,
  usercontentOrigin,
  dev,
  framedBy,
}: CspOptions): [string, string][] {
  return [
    ['default-src', "'self'"],
    ['script-src', `'self' 'nonce-${nonce}'`],
    ['frame-src', usercontentOrigin],
    ['connect-src', dev ? "'self' ws: wss:" : "'self'"],
    ['worker-src', "'self' blob:"],
    ['img-src', "'self' data: https:"],
    ['style-src', "'self' 'unsafe-inline'"],
    ['font-src', "'self' data:"],
    ['object-src', "'none'"],
    ['base-uri', "'none'"],
    ['form-action', "'self'"],
    ['frame-ancestors', framedBy ?? "'none'"],
  ];
}

export function contentSecurityPolicy(options: CspOptions): string {
  return cspDirectives(options)
    .map(([name, value]) => `${name} ${value}`)
    .join('; ');
}

/** Sent on every response, pages and assets alike (next.config.ts `headers()`). */
export const STATIC_SECURITY_HEADERS: readonly { key: string; value: string }[] = [
  // Two years, subdomains included; no `preload` until the owner submits the domain (OQ-69).
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
];
