'use client';
// LR-74: the page an emailed sign-in link opens. It signs in only when the person presses the
// button, which sends the token with a POST and the app's request headers (SEC-13), so a mail
// scanner, a redirect or a link on another site can't use the link up or swap the browser into
// someone else's account. The page first says which account the link is for, and which account
// this browser leaves. The token is in the URL's fragment, which never reaches a server; it is
// taken out of the address bar at once.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { LogoMark } from '../../components/shell/LogoMark.tsx';
import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { Checkbox } from '../../components/ui/Checkbox.tsx';
import { api, endpoints, isApiError } from '../../lib/api/index.ts';
import { signInErrorMessage } from './messages.ts';
import { LegalLine } from './SignInForm.tsx';

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** The token in `#<token>`, if the fragment is one. */
export function tokenFromHash(hash: string): string | undefined {
  const value = hash.startsWith('#') ? hash.slice(1) : hash;
  return TOKEN_RE.test(value) ? value : undefined;
}

/**
 * The fragment's token, read once per page load and kept: the address bar loses it right after.
 * Null when the address has none.
 */
let captured: { href: string; token: string | null } | undefined;
function capturedToken(): string | null {
  if (captured?.href !== window.location.pathname)
    captured = {
      href: window.location.pathname,
      token: tokenFromHash(window.location.hash) ?? null,
    };
  return captured.token;
}
/** Forgets the token read, for the next page load (tests render the page several times). */
export function forgetCapturedToken(): void {
  captured = undefined;
}
const noSubscription = () => () => undefined;

export function LinkConfirm() {
  // Undefined while rendered on the server and during hydration, then the token or null.
  const token = useSyncExternalStore<string | null | undefined>(
    noSubscription,
    capturedToken,
    () => undefined,
  );
  useEffect(() => {
    // Out of the address bar and history, so a shared screenshot or a back button doesn't keep it.
    if (window.location.hash !== '')
      window.history.replaceState(null, '', window.location.pathname);
  }, []);

  const peek = useQuery({
    queryKey: ['magic-link-peek', token],
    queryFn: () => api.call(endpoints.peekMagicLink, { body: { token: token ?? '' } }),
    enabled: typeof token === 'string',
    retry: false,
    staleTime: Infinity,
  });
  // Who this browser is signed in as now, if anyone. A 401 is caught here: elsewhere it sends
  // the browser to /sign-in, and being signed out is the usual case on this page.
  const me = useQuery({
    queryKey: ['magic-link-current-user'],
    queryFn: async () => {
      try {
        return await api.call(endpoints.me);
      } catch (e) {
        if (isApiError(e, 'UNAUTHENTICATED')) return null;
        throw e;
      }
    },
    retry: false,
    staleTime: Infinity,
  });
  // LR-36: a new account can say the invite link it came through isn't from someone it knows.
  const [notInvited, setNotInvited] = useState(false);
  const verify = useMutation({
    mutationFn: () =>
      api.call(endpoints.verifyMagicLink, {
        body: notInvited ? { token: token ?? '', invite: false } : { token: token ?? '' },
      }),
    onSuccess: () => {
      // A full load, so the new session cookie is used everywhere; `/` follows a remembered page.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- the full load is the point
      window.location.assign('/');
    },
  });

  const invalid =
    token === null ||
    isApiError(peek.error, 'MAGIC_LINK_INVALID') ||
    isApiError(peek.error, 'VALIDATION_FAILED') ||
    isApiError(verify.error, 'MAGIC_LINK_INVALID') ||
    isApiError(verify.error, 'VALIDATION_FAILED');
  const inviteRequired = isApiError(verify.error, 'INVITE_REQUIRED');
  const failed = (peek.isError || verify.isError) && !invalid && !inviteRequired;
  const address = peek.data?.email;
  const current = me.data?.user.email ?? undefined;
  const other = current !== undefined && address !== undefined && current !== address;

  return (
    <section className="flex w-full max-w-[420px] flex-col gap-4 rounded-dialog bg-surface p-8 shadow-overlay">
      <div className="flex items-center gap-2.5 text-[19px] font-bold" aria-hidden="true">
        <LogoMark size={28} />
        dotpane
      </div>
      <h1 className="mt-2 text-[28px] leading-tight font-bold tracking-[-0.035em]">
        Sign in to Dotpane
      </h1>
      {invalid || inviteRequired || failed ? (
        <>
          <p
            role="alert"
            className="rounded-control bg-danger-soft px-4 py-3 text-sm font-semibold text-danger"
          >
            {inviteRequired
              ? signInErrorMessage('invite_required')
              : invalid
                ? signInErrorMessage('link_invalid')
                : "Sign-in didn't work. Try again in a minute."}
          </p>
          <a href="/sign-in" className={buttonClasses('secondary')}>
            Back to sign in
          </a>
        </>
      ) : address === undefined ? (
        <p role="status" className="text-sm text-muted">
          Checking your link…
        </p>
      ) : (
        <>
          <p className="text-sm">
            This link signs you in as <strong className="break-all">{address}</strong>.
          </p>
          {other && (
            <p className="rounded-control bg-surface-muted px-4 py-3 text-sm">
              This browser is signed in as <strong className="break-all">{current}</strong>. Signing
              in here signs that account out.
            </p>
          )}
          {peek.data?.invitedBy !== undefined && (
            <div className="flex flex-col gap-2 rounded-control bg-surface-muted px-4 py-3 text-sm">
              <p>
                Invited by <strong className="break-all">{peek.data.invitedBy}</strong>, through
                their invite link.
              </p>
              <Checkbox
                label="Not invited by them"
                checked={notInvited}
                onChange={(e) => {
                  setNotInvited(e.target.checked);
                }}
              />
            </div>
          )}
          <p className="text-sm text-muted">
            If you didn’t ask for this link, close this page. Nothing happens until you press the
            button.
          </p>
          {/* A long address is cut with an ellipsis inside the button (OQ-116, screen 2): it never
              spills past the button or widens the page. The full address is in the line above. */}
          <Button
            variant="primary"
            className="max-w-full"
            title={`Sign in as ${address}`}
            loading={verify.isPending}
            onClick={() => {
              verify.mutate();
            }}
          >
            <span className="truncate">Sign in as {address}</span>
          </Button>
          <LegalLine />
        </>
      )}
    </section>
  );
}
