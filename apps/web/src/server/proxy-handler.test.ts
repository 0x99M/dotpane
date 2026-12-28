// The proxy: /api forwarding (SEC-18), the session gate, and the per-request CSP (SEC-17).
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import type { WebConfig } from '../config.ts';
import { sec17Csp } from '../security/spec.ts';
import { apiTarget, handleRequest, isApiPath } from './proxy-handler.ts';

const CONFIG: WebConfig = {
  nodeEnv: 'production',
  appOrigin: 'https://app.dotpane.com',
  usercontentOrigin: 'https://dotpane-usercontent.com',
  apiInternalUrl: 'http://api.railway.internal:4000',
  wallWindowMinPanes: 20,
};

const request = (path: string, cookie?: string) =>
  new NextRequest(`https://app.dotpane.com${path}`, {
    headers: cookie === undefined ? {} : { cookie },
  });

describe('proxy', () => {
  it('forwards /api/* to the private api url, keeping path and query', () => {
    const res = handleRequest(request('/api/v1/canvases?x=1&y=%20'), CONFIG, 'n');
    expect(res.headers.get('x-middleware-rewrite')).toBe(
      'http://api.railway.internal:4000/v1/canvases?x=1&y=%20',
    );
    expect(res.headers.get('content-security-policy')).toBeNull();
  });

  it('forwards api requests without a session (the api decides)', () => {
    const res = handleRequest(request('/api/v1/auth/github/start'), CONFIG, 'n');
    expect(res.headers.get('x-middleware-rewrite')).toBe(
      'http://api.railway.internal:4000/v1/auth/github/start',
    );
  });

  it('apiTarget and isApiPath', () => {
    expect(apiTarget('/api', '', CONFIG.apiInternalUrl).href).toBe(
      'http://api.railway.internal:4000/',
    );
    expect(isApiPath('/api')).toBe(true);
    expect(isApiPath('/api/v1/me')).toBe(true);
    expect(isApiPath('/apiary')).toBe(false);
    expect(isApiPath('/account')).toBe(false);
  });

  it('TC-PX-075 an /api path can only ever reach the api: never a host named in the path (LR-49, SEC-18)', () => {
    const paths = [
      '/api//evil.example/x',
      '/api///evil.example',
      '/api/\\evil.example/x',
      '/api/\\\\evil.example',
      '/api/%2F%2Fevil.example',
      '/api/..//evil.example',
      '/api/http://evil.example/',
      '/api/@evil.example',
    ];
    for (const path of paths) {
      const target = apiTarget(path, '?q=//evil.example', CONFIG.apiInternalUrl);
      expect(target.origin, path).toBe('http://api.railway.internal:4000');
      expect(target.search, path).toBe('?q=//evil.example');
    }
    expect(apiTarget('/api/v1/me', '', CONFIG.apiInternalUrl).href).toBe(
      'http://api.railway.internal:4000/v1/me',
    );
  });

  it('TC-HL-001 web: GET /healthz → 200 "ok" without a session, never cached', async () => {
    const res = handleRequest(request('/healthz'), CONFIG, 'n');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('pages without a session cookie redirect to /sign-in on the app origin', () => {
    expect(handleRequest(request('/'), CONFIG, 'n').headers.get('location')).toBe(
      'https://app.dotpane.com/sign-in',
    );
  });

  it('TC-AU-035 the redirect carries the page in `next`, so sign-in can come back to it', () => {
    const cases: [string, string][] = [
      ['/account', '/sign-in?next=%2Faccount'],
      ['/c/123', '/sign-in?next=%2Fc%2F123'],
      ['/panes', '/sign-in?next=%2Fpanes'],
      ['/market?sort=new', '/sign-in?next=%2Fmarket%3Fsort%3Dnew'],
      // Not a path it returns to: plain /sign-in.
      ['/c/1?x=a@b', '/sign-in'],
    ];
    for (const [path, location] of cases) {
      const res = handleRequest(request(path), CONFIG, 'n');
      expect(res.status, path).toBe(307);
      expect(res.headers.get('location'), path).toBe(`https://app.dotpane.com${location}`);
    }
  });

  it('a page with a session gets the SEC-17 CSP on the response and on the request', () => {
    const res = handleRequest(request('/account', '__Host-dp_session=abc'), CONFIG, 'nonce123');
    const csp = sec17Csp(CONFIG.usercontentOrigin, 'nonce123');
    expect(res.headers.get('content-security-policy')).toBe(csp);
    expect(res.headers.get('location')).toBeNull();
    // NextResponse.next({request: {headers}}) carries overridden request headers like this.
    expect(res.headers.get('x-middleware-override-headers')).toContain('content-security-policy');
    expect(res.headers.get('x-middleware-request-content-security-policy')).toBe(csp);
  });

  it('/sign-in renders without a session, with the CSP', () => {
    const res = handleRequest(request('/sign-in?error=invite_required'), CONFIG, 'n2');
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('content-security-policy')).toBe(
      sec17Csp(CONFIG.usercontentOrigin, 'n2'),
    );
  });

  it('TC-SET-003 the tab icon is served without a session, with the CSP; nothing beside it is', () => {
    const res = handleRequest(request('/icon.svg?abc123'), CONFIG, 'n3');
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('content-security-policy')).toBe(
      sec17Csp(CONFIG.usercontentOrigin, 'n3'),
    );
    // The exact file only: a path that starts or ends like it still asks for sign-in.
    for (const path of ['/icon.svg/x', '/icon.svgz', '/icons.svg', '/c/icon.svg', '/Icon.svg'])
      expect(handleRequest(request(path), CONFIG, 'n').headers.get('location'), path).toContain(
        '/sign-in',
      );
  });

  it('TC-MCP-013 OAuth discovery goes to the api; the consent page renders without a session', () => {
    for (const path of [
      '/.well-known/oauth-authorization-server',
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/api/v1/mcp',
    ])
      expect(handleRequest(request(path), CONFIG, 'n').headers.get('x-middleware-rewrite')).toBe(
        `http://api.railway.internal:4000${path}`,
      );
    // Nothing else under /.well-known reaches the api.
    for (const path of [
      '/.well-known/openid-configuration',
      '/.well-known/oauth-protected-resource/x',
    ])
      expect(
        handleRequest(request(path), CONFIG, 'n').headers.get('x-middleware-rewrite'),
      ).toBeNull();
    const consent = handleRequest(request('/oauth/authorize?client_id=x'), CONFIG, 'n3');
    expect(consent.headers.get('location')).toBeNull();
    expect(consent.headers.get('content-security-policy')).toBe(
      sec17Csp(CONFIG.usercontentOrigin, 'n3'),
    );
    // A seller's public page (FR-15.1) renders without a session; the Marketplace itself doesn't.
    const seller = handleRequest(request('/u/kite-studio'), CONFIG, 'n4');
    expect(seller.headers.get('location')).toBeNull();
    expect(seller.headers.get('content-security-policy')).toBe(
      sec17Csp(CONFIG.usercontentOrigin, 'n4'),
    );
    for (const path of ['/market', '/u', '/studio', '/user/x'])
      expect(handleRequest(request(path), CONFIG, 'n').headers.get('location'), path).toBe(
        `https://app.dotpane.com/sign-in?next=${encodeURIComponent(path)}`,
      );
  });

  it('TC-SH-019 a read-only link’s page renders without a session, with the CSP (FR-17.2)', () => {
    const res = handleRequest(request(`/v/${'a'.repeat(32)}${'B'.repeat(22)}`), CONFIG, 'n5');
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('content-security-policy')).toBe(
      sec17Csp(CONFIG.usercontentOrigin, 'n5'),
    );
    // Only that prefix: /v itself and look-alikes still need a session.
    for (const path of ['/v', '/view/x', '/vx/y'])
      expect(handleRequest(request(path), CONFIG, 'n').headers.get('location'), path).toBe(
        `https://app.dotpane.com/sign-in?next=${encodeURIComponent(path)}`,
      );
  });

  it('TC-HDR-014 only the wall window may be framed, only by the public site, and only where the site is named (SEC-17, OQ-147)', () => {
    const SITE = 'https://dotpane.com';
    const withSite: WebConfig = { ...CONFIG, siteOrigin: SITE };
    const sealed = sec17Csp(CONFIG.usercontentOrigin, 'n');
    expect(sealed).toContain("frame-ancestors 'none'");
    // The window renders without a session, and its policy differs from SEC-17's in the one
    // directive: the site may frame it, and nothing else may.
    const window = handleRequest(request('/wall/window'), withSite, 'n');
    expect(window.headers.get('location')).toBeNull();
    expect(window.headers.get('content-security-policy')).toBe(
      sealed.replace("frame-ancestors 'none'", `frame-ancestors ${SITE}`),
    );
    expect(window.headers.get('x-middleware-request-content-security-policy')).toBe(
      window.headers.get('content-security-policy'),
    );
    // A session changes nothing about it.
    expect(
      handleRequest(request('/wall/window', '__Host-dp_session=abc'), withSite, 'n').headers.get(
        'content-security-policy',
      ),
    ).toBe(window.headers.get('content-security-policy'));
    // Every other page stays sealed with the site named: the public canvas itself, the owner's
    // page, sign-in, a canvas, a read-only link, and addresses that only look like the window.
    for (const path of [
      '/',
      '/wall',
      '/wall?pane=01930000-0000-7000-8000-0000000000a1',
      '/wall/mine',
      '/wall/window/x',
      '/wall/windows',
      '/sign-in',
      '/account',
      '/c/abc',
      `/v/${'a'.repeat(32)}${'B'.repeat(22)}`,
      '/u/someone',
    ]) {
      const res = handleRequest(request(path, '__Host-dp_session=abc'), withSite, 'n');
      expect(res.headers.get('content-security-policy'), path).toBe(sealed);
    }
    // Without a session those look-alikes are not public pages either.
    for (const path of ['/wall/window/x', '/wall/windows', '/Wall/Window'])
      expect(handleRequest(request(path), withSite, 'n').headers.get('location'), path).toContain(
        '/sign-in',
      );
    // No site named (the default): the window is sealed like every page.
    expect(
      handleRequest(request('/wall/window'), CONFIG, 'n').headers.get('content-security-policy'),
    ).toBe(sealed);
  });

  it('development relaxes connect-src only', () => {
    const res = handleRequest(request('/sign-in'), { ...CONFIG, nodeEnv: 'development' }, 'n');
    expect(res.headers.get('content-security-policy')).toBe(
      sec17Csp(CONFIG.usercontentOrigin, 'n').replace(
        "connect-src 'self'",
        "connect-src 'self' ws: wss:",
      ),
    );
  });
});
