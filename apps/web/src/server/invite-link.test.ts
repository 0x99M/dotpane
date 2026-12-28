// Invite links (FR-16.7, OQ-100): `/i/<code>` keeps the code in `dp_ref` and goes to /sign-in.
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import type { WebConfig } from '../config.ts';
import { inviteLinkResponse } from './invite-link.ts';
import { handleRequest } from './proxy-handler.ts';

const ORIGIN = 'https://app.dotpane.com';
const CONFIG: WebConfig = {
  nodeEnv: 'production',
  appOrigin: ORIGIN,
  usercontentOrigin: 'https://dotpane-usercontent.com',
  apiInternalUrl: 'http://api.railway.internal:4000',
  wallWindowMinPanes: 20,
};

describe('invite links', () => {
  it('TC-RF-006 a code sets dp_ref (HttpOnly, Secure, Lax, host-only, 30 days) and redirects 303 to /sign-in', () => {
    const res = inviteLinkResponse('k3x9q2mz', ORIGIN);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${ORIGIN}/sign-in`);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie.split('; ')).toEqual([
      'dp_ref=k3x9q2mz',
      'Path=/',
      'Max-Age=2592000',
      'HttpOnly',
      'Secure',
      'SameSite=Lax',
    ]);
    expect(cookie).not.toMatch(/Domain=/i);

    // Anything that isn't a code: just the redirect, no cookie.
    for (const bad of ['K3X9Q2MZ', 'short', 'k3x9q2mz9', 'k3x9q2m;', '..%2F..', '', 'a b c d '])
      expect(inviteLinkResponse(bad, ORIGIN).headers.get('set-cookie'), bad).toBeNull();
    expect(inviteLinkResponse('nope', ORIGIN).headers.get('location')).toBe(`${ORIGIN}/sign-in`);
  });

  it('the link opens without a session; other pages still need one', () => {
    const open = handleRequest(new NextRequest(`${ORIGIN}/i/k3x9q2mz`), CONFIG, 'n');
    expect(open.headers.get('location')).toBeNull();
    expect(open.headers.get('content-security-policy')).toContain("default-src 'self'");
    const gated = handleRequest(new NextRequest(`${ORIGIN}/invite`), CONFIG, 'n');
    expect(gated.headers.get('location')).toBe(`${ORIGIN}/sign-in?next=%2Finvite`);
  });

  it('TC-AU-035 a `next` app path goes on to sign-in; anything else is dropped', () => {
    const to = (next: string) =>
      inviteLinkResponse('k3x9q2mz', ORIGIN, next).headers.get('location');
    expect(to('/gallery/weather-max')).toBe(`${ORIGIN}/sign-in?next=%2Fgallery%2Fweather-max`);
    for (const bad of ['https://evil.example', '//evil.example', '/i/k3x9q2mz', '/sign-in'])
      expect(to(bad), bad).toBe(`${ORIGIN}/sign-in`);
    // The cookie is set either way.
    expect(inviteLinkResponse('k3x9q2mz', ORIGIN, '//evil').headers.get('set-cookie')).toMatch(
      /^dp_ref=k3x9q2mz;/,
    );
  });
});
