// What src/proxy.ts does for each request, kept free of Next's file conventions so it can be
// tested directly:
//   - `/healthz` answers 200 here, for Railway's health check (TDD §16.2, TC-HL-001);
//   - `/api/:path*` is forwarded to the api on the private network (TDD §2, SEC-18), so the
//     browser only ever talks to one origin;
//   - pages other than the public ones (and the tab icon, OQ-131) need a session cookie, or redirect to /sign-in (the api still
//     checks the session on every call; this only avoids rendering a shell for nobody), with
//     `next=<the page>` so sign-in can come back to it (features/auth/return-to.ts, OQ-100);
//   - every page gets the SEC-17 CSP with a fresh nonce, on the response and on the request
//     (where Next.js reads the nonce for the scripts it renders). No page may be framed, but
//     the wall window by the public site (OQ-147).
import { AUTH, WALL_WINDOW } from '@dotpane/shared/constants';
import { type NextRequest, NextResponse } from 'next/server';

import type { WebConfig } from '../config.ts';
import { signInFor } from '../features/auth/return-to.ts';
import { contentSecurityPolicy } from '../security/headers.ts';

/**
 * Pages that render without a session. The OAuth consent page checks the session itself, so it
 * can remember the request and come back to it after sign-in (FR-14.6).
 */
export const PUBLIC_PAGES: ReadonlySet<string> = new Set([
  '/sign-in',
  '/sign-in/link',
  '/oauth/authorize',
  // FR-21: the public canvas, for anyone. `/wall/mine`, a user's own pane on it, needs a session.
  '/wall',
  // OQ-147: today's wall alone, for the public site to show inside its landing page.
  WALL_WINDOW.path,
]);

/**
 * SEC-17, OQ-147: the one origin that may show this page inside its own. Only the wall window,
 * only by the public site, and only where the site is named; for every other page, and without
 * a site, nothing may (`frame-ancestors 'none'`).
 */
export const framedBy = (pathname: string, config: WebConfig): string | undefined =>
  pathname === WALL_WINDOW.path ? config.siteOrigin : undefined;

/**
 * Pages under these render without a session too: a seller's public page (FR-15.1), an invite
 * link, which only sets its cookie and redirects to /sign-in (FR-16.7), and a read-only link to
 * a canvas (FR-17.2), whose token is checked by the api.
 */
export const PUBLIC_PAGE_PREFIXES: readonly string[] = ['/u/', '/i/', '/v/'];

export const isPublicPage = (pathname: string) =>
  PUBLIC_PAGES.has(pathname) || PUBLIC_PAGE_PREFIXES.some((p) => pathname.startsWith(p));

/**
 * Files served without a session: the tab icon (app/icon.svg), which /sign-in and the public
 * pages show too. `/favicon.ico` never reaches this code (src/proxy.ts's matcher).
 */
export const PUBLIC_FILES: ReadonlySet<string> = new Set(['/icon.svg']);

/** OAuth discovery documents (RFC 9728, RFC 8414) live at the origin's root, served by the api. */
export const isOAuthDiscovery = (pathname: string) =>
  pathname === '/.well-known/oauth-authorization-server' ||
  pathname === '/.well-known/oauth-protected-resource' ||
  pathname === '/.well-known/oauth-protected-resource/api/v1/mcp';

export const isApiPath = (pathname: string) => pathname === '/api' || pathname.startsWith('/api/');

/**
 * `/api/v1/me?x=1` → `{API_INTERNAL_URL}/v1/me?x=1`. LR-49: the path is set on the api's own
 * origin, never parsed as a reference, so `/api//host/x` or `/api/\\host` can't point anywhere
 * else (Next.js also redirects such paths before this runs); any other origin is refused.
 */
export function apiTarget(pathname: string, search: string, apiInternalUrl: string): URL {
  const base = new URL(apiInternalUrl);
  const rest = pathname.slice('/api'.length);
  const target = new URL(base.origin);
  target.pathname = rest === '' ? '/' : rest;
  target.search = search;
  if (target.origin !== base.origin) throw new Error('api target left the api origin');
  return target;
}

export function handleRequest(
  request: NextRequest,
  config: WebConfig,
  nonce: string,
): NextResponse {
  const { pathname, search } = request.nextUrl;
  if (pathname === '/healthz')
    return new NextResponse('ok', {
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  if (isApiPath(pathname)) {
    let target: URL;
    try {
      target = apiTarget(pathname, search, config.apiInternalUrl);
    } catch {
      return new NextResponse(null, { status: 400 });
    }
    return NextResponse.rewrite(target);
  }
  if (isOAuthDiscovery(pathname))
    return NextResponse.rewrite(new URL(pathname, config.apiInternalUrl));

  if (
    !isPublicPage(pathname) &&
    !PUBLIC_FILES.has(pathname) &&
    !request.cookies.has(AUTH.sessionCookie)
  )
    return NextResponse.redirect(new URL(signInFor(`${pathname}${search}`), config.appOrigin), 307);

  const csp = contentSecurityPolicy({
    nonce,
    usercontentOrigin: config.usercontentOrigin,
    dev: config.nodeEnv === 'development',
    framedBy: framedBy(pathname, config),
  });
  const headers = new Headers(request.headers);
  headers.set('content-security-policy', csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('content-security-policy', csp);
  return response;
}
