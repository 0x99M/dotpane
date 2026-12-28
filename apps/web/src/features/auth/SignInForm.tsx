'use client';
// Sign in (UI-BASIC §3.1): an email link or the code in the same email (OQ-115), and GitHub when
// the api has it configured (OQ-85). The
// magic-link request always answers 202, so the page always says "Check your inbox" (no account
// enumeration, OQ-01); invite-required only shows after the GitHub callback. A `next` page is
// remembered here, so `/` returns to it after sign-in (return-to.ts, OQ-100).
import { AUTH } from '@dotpane/shared/constants';
import { useMutation, useQuery } from '@tanstack/react-query';
import { type SubmitEvent, useEffect, useState } from 'react';

import { LogoMark } from '../../components/shell/LogoMark.tsx';
import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { api, endpoints, errorMessage, isApiError } from '../../lib/api/index.ts';
import { queryKeys } from '../../lib/query.ts';
import { signInErrorMessage } from './messages.ts';
import { rememberReturn } from './return-to.ts';

const LINK_MINUTES = AUTH.magicLinkTtlMs / 60_000;

function requestError(error: unknown): string {
  if (isApiError(error, 'RATE_LIMITED'))
    return 'Too many sign-in emails. Wait a few minutes and try again.';
  if (isApiError(error, 'VALIDATION_FAILED')) return 'Enter a valid email address.';
  return errorMessage(error);
}

function codeError(error: unknown): string {
  if (isApiError(error, 'RATE_LIMITED'))
    return 'Too many tries. Wait 15 minutes, or open the link in the email.';
  if (isApiError(error, 'INVITE_REQUIRED')) return signInErrorMessage('invite_required') ?? '';
  if (isApiError(error, 'MAGIC_LINK_INVALID') || isApiError(error, 'VALIDATION_FAILED'))
    return 'That code isn’t right, or it has expired. Check the newest email.';
  return errorMessage(error);
}

export function SignInForm({
  error,
  next,
}: {
  error?: string | undefined;
  next?: string | undefined;
}) {
  const [email, setEmail] = useState('');
  useEffect(() => {
    if (next !== undefined) rememberReturn(next);
  }, [next]);
  const request = useMutation({
    mutationFn: (address: string) =>
      api.call(endpoints.requestMagicLink, { body: { email: address } }),
  });
  // OQ-115: the code from the same email, for when it is open on another device.
  const [code, setCode] = useState('');
  const verifyCode = useMutation({
    mutationFn: (typed: string) =>
      api.call(endpoints.verifyMagicCode, { body: { email: email.trim(), code: typed } }),
    onSuccess: () => {
      // A full load, so the new session cookie is used everywhere; `/` follows a remembered page.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- the full load is the point
      window.location.assign('/');
    },
  });
  const submitCode = (event: SubmitEvent) => {
    event.preventDefault();
    verifyCode.mutate(code.replace(/\s/gu, ''));
  };
  const redirectError = signInErrorMessage(error);
  // Until the answer arrives (or if it fails) there is no GitHub button: one that can't work is
  // worse than one that appears a moment later.
  const providers = useQuery({
    queryKey: queryKeys.authProviders,
    queryFn: () => api.call(endpoints.authProviders),
    staleTime: Infinity,
  });

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    request.mutate(email.trim());
  };

  return (
    <section className="flex w-full max-w-[420px] flex-col gap-4 rounded-dialog bg-surface p-8 shadow-overlay">
      <div className="flex items-center gap-2.5 text-[19px] font-bold" aria-hidden="true">
        <LogoMark size={28} />
        dotpane
      </div>
      <h1 className="mt-2 text-[28px] leading-tight font-bold tracking-[-0.035em]">
        Sign in to Dotpane
      </h1>
      {redirectError !== undefined && !request.isSuccess && (
        <p
          role="alert"
          className="rounded-control bg-danger-soft px-4 py-3 text-sm font-semibold text-danger"
        >
          {redirectError}
        </p>
      )}
      {request.isSuccess ? (
        <div className="flex flex-col gap-3">
          <p role="status" className="text-sm">
            Check your inbox. The link and the code work for {LINK_MINUTES} minutes.
          </p>
          {/* OQ-135: a mailbox that has not seen Dotpane before may file the email as junk. */}
          <p className="text-sm text-muted">Not there in a minute? Look in Junk or Spam.</p>
          <form onSubmit={submitCode} className="flex flex-col gap-3">
            <Input
              label="Code from the email"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]*"
              maxLength={7}
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                verifyCode.reset();
              }}
              {...(verifyCode.isError ? { error: codeError(verifyCode.error) } : {})}
            />
            <Button
              type="submit"
              variant="primary"
              loading={verifyCode.isPending}
              disabled={code.replace(/\s/gu, '').length !== 6}
            >
              Sign in with the code
            </Button>
          </form>
          <Button
            variant="ghost"
            onClick={() => {
              request.reset();
              verifyCode.reset();
              setCode('');
            }}
          >
            Use a different email
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate={false}>
          <Input
            label="Email"
            type="email"
            name="email"
            autoComplete="email"
            required
            maxLength={254}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
            }}
            {...(request.isError ? { error: requestError(request.error) } : {})}
          />
          <Button type="submit" variant="primary" loading={request.isPending}>
            Email me a link
          </Button>
          <LegalLine />
        </form>
      )}
      {providers.data?.github === true && (
        <>
          <div className="flex items-center gap-3 text-xs text-muted" aria-hidden="true">
            <span className="h-px flex-1 bg-border" />
            or
            <span className="h-px flex-1 bg-border" />
          </div>
          {/* A navigation, not a fetch: the api redirects to GitHub and back. */}
          <a href="/api/v1/auth/github/start" className={buttonClasses('secondary')}>
            Continue with GitHub
          </a>
        </>
      )}
    </section>
  );
}

/** LR-85: signing in makes an account, and the Terms say that is when they are agreed to. */
export function LegalLine() {
  return (
    <p className="text-xs text-muted">
      Signing in makes an account if you have none. By signing in you agree to the{' '}
      <a href="https://dotpane.com/terms" className="underline">
        Terms
      </a>{' '}
      and the{' '}
      <a href="https://dotpane.com/privacy" className="underline">
        Privacy Policy
      </a>
      .
    </p>
  );
}
