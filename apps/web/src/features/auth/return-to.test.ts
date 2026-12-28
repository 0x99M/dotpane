// @vitest-environment happy-dom
// Coming back to the page that asked for sign-in (OQ-100): only same-origin app paths, once,
// within 30 minutes; never an open redirect.
import { beforeEach, describe, expect, it } from 'vitest';

import { isReturnPath, rememberReturn, signInFor, takeReturn } from './return-to.ts';

beforeEach(() => {
  localStorage.clear();
});

describe('TC-AU-034 the return path', () => {
  it('accepts app pages on this origin and nothing else', () => {
    for (const ok of ['/c/123', '/gallery/weather-max', '/market?sort=new', '/account', '/invite'])
      expect(isReturnPath(ok), ok).toBe(true);
    for (const bad of [
      'https://evil.example/c/1',
      '//evil.example/c/1',
      '/\\evil.example',
      '/%2F%2Fevil.example',
      '/%5cevil.example',
      'javascript:alert(1)',
      '/c/1@evil.example',
      '/c/1#x',
      'c/1',
      '',
      '/',
      '/sign-in',
      '/api/v1/me',
      '/api',
      '/i/k3x9q2mz',
      '/oauth/authorize?client_id=x',
      `/c/${'a'.repeat(600)}`,
      // LR-76: what the browser resolves them to is the api, OAuth, sign-in or another site.
      '/x/../api/v1/auth/magic-link/verify?token=abc',
      '/./api/v1/me',
      '/x/%2e%2e/api/v1/me',
      '/x/%2E%2E/oauth/authorize?client_id=x',
      '/x/../oauth/authorize?client_id=x',
      '/c/../sign-in/link',
      '/sign-in/link',
      '/.//evil.example/x',
      '/c/./1',
    ])
      expect(isReturnPath(bad), bad).toBe(false);
  });

  it('the sign-in address carries it only when it may come back', () => {
    expect(signInFor('/c/123')).toBe('/sign-in?next=%2Fc%2F123');
    expect(signInFor('/market?sort=new')).toBe('/sign-in?next=%2Fmarket%3Fsort%3Dnew');
    expect(signInFor('/')).toBe('/sign-in');
    expect(signInFor('//evil.example')).toBe('/sign-in');
  });

  it('is followed once, within 30 minutes, and a planted one is refused', () => {
    const now = 1_000_000;
    rememberReturn('/gallery/weather-max', now);
    expect(takeReturn(now + 60_000)).toBe('/gallery/weather-max');
    expect(takeReturn(now + 60_000)).toBeUndefined(); // once
    rememberReturn('/c/123', now);
    expect(takeReturn(now + 31 * 60_000)).toBeUndefined(); // too old
    rememberReturn('//evil.example', now);
    expect(takeReturn(now)).toBeUndefined(); // never stored
    localStorage.setItem('dp:return-to', JSON.stringify({ path: '//evil.example/x', at: now }));
    expect(takeReturn(now)).toBeUndefined(); // planted: refused
    localStorage.setItem('dp:return-to', '{not json');
    expect(takeReturn(now)).toBeUndefined();
  });
});
