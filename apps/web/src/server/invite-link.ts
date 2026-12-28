// `/i/<code>` (FR-16.7, OQ-100): an invite link. A well-formed code is kept in the `dp_ref`
// cookie (HttpOnly, Secure, SameSite=Lax, host-only, 30 days) and the browser goes on to sign in;
// the api reads it only when it creates a new account. It is never a way in: while sign-up is
// invite-only, only addresses on the invite list can sign up, cookie or not. Anything else is
// just a redirect to /sign-in. A `next` app path (`?next=/gallery/<slug>`) goes on to sign-in, so
// a post's link can land on a Gallery pane (features/auth/return-to.ts); any other is dropped.
import { REFERRALS } from '@dotpane/shared/constants';
import { NextResponse } from 'next/server';

import { signInFor } from '../features/auth/return-to.ts';

export function inviteLinkResponse(code: string, appOrigin: string, next?: string): NextResponse {
  const response = NextResponse.redirect(
    new URL(next === undefined ? '/sign-in' : signInFor(next), appOrigin),
    303,
  );
  response.headers.set('cache-control', 'no-store');
  if (REFERRALS.codePattern.test(code))
    response.headers.append(
      'set-cookie',
      `${REFERRALS.cookie}=${code}; Path=/; Max-Age=${String(REFERRALS.cookieMaxAgeSeconds)}; HttpOnly; Secure; SameSite=Lax`,
    );
  return response;
}
