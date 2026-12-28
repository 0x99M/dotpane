// SEC-17: the web CSP is exactly the one in TDD §11; development relaxes connect-src only
// (TC-HDR-005 for the builder; web.sec.test.ts checks the running server).
import { describe, expect, it } from 'vitest';

import { contentSecurityPolicy, cspDirectives, STATIC_SECURITY_HEADERS } from './headers.ts';
import { parseCsp, sec17Csp } from './spec.ts';

const UC = 'https://dotpane-usercontent.com';

describe('web CSP (SEC-17)', () => {
  it('production: exactly the SEC-17 policy, nonce filled in', () => {
    expect(contentSecurityPolicy({ nonce: 'abc_-123', usercontentOrigin: UC, dev: false })).toBe(
      sec17Csp(UC, 'abc_-123'),
    );
  });

  it('TC-HDR-005 development differs from production in connect-src only', () => {
    const prod = cspDirectives({ nonce: 'n', usercontentOrigin: UC, dev: false });
    const dev = cspDirectives({ nonce: 'n', usercontentOrigin: UC, dev: true });
    expect(dev.map(([name]) => name)).toEqual(prod.map(([name]) => name));
    const differing = dev.filter(([, value], i) => prod[i]?.[1] !== value).map(([n]) => n);
    expect(differing).toEqual(['connect-src']);
    expect(Object.fromEntries(dev)['connect-src']).toBe("'self' ws: wss:");
  });

  it('TC-HDR-014 a page framed by the public site differs in frame-ancestors only (OQ-147)', () => {
    const sealed = cspDirectives({ nonce: 'n', usercontentOrigin: UC, dev: false });
    const framed = cspDirectives({
      nonce: 'n',
      usercontentOrigin: UC,
      dev: false,
      framedBy: 'https://dotpane.com',
    });
    const differing = framed.filter(([, value], i) => sealed[i]?.[1] !== value);
    expect(differing).toEqual([['frame-ancestors', 'https://dotpane.com']]);
    expect(Object.fromEntries(sealed)['frame-ancestors']).toBe("'none'");
    expect(
      cspDirectives({ nonce: 'n', usercontentOrigin: UC, dev: false, framedBy: undefined }),
    ).toEqual(sealed);
  });

  it('parseCsp splits directives', () => {
    expect(parseCsp("default-src 'self'; img-src a b;")).toEqual([
      ['default-src', "'self'"],
      ['img-src', 'a b'],
    ]);
  });

  it('static headers: HSTS, nosniff, Referrer-Policy', () => {
    const headers = Object.fromEntries(STATIC_SECURITY_HEADERS.map((h) => [h.key, h.value]));
    expect(headers).toEqual({
      'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
  });
});
