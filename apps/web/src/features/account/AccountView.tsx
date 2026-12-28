'use client';
// Settings → Account (UI-BASIC §3.7; OQ-116, screen 17): the email, how the user signs in, Sign
// out for this browser, and "Delete account…" as a quiet red link on a row of its own, done only
// after typing the email (FR-01.5; the api checks `confirm` too). `/account` is also where the
// sections are listed first on a phone (SettingsShell).
import { useMutation } from '@tanstack/react-query';
import { type ReactNode, type SubmitEvent, useState } from 'react';

import { ThemeSwitch } from '../../components/shell/ThemeSwitch.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Dialog, DialogBar } from '../../components/ui/Dialog.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { useMe, useSignOut } from '../../lib/hooks.ts';
import { leaveForSignIn } from '../../lib/session.ts';
import { SettingsShell } from './SettingsShell.tsx';

const CARD = 'rounded-card bg-surface shadow-card';

/** A row of the Account section: what it is, a line on it, and what can be done. */
function Row({ title, line, children }: { title: string; line: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-4 first:border-t-0 md:px-6">
      <div className="flex min-w-0 flex-col">
        <span className="font-bold break-words">{title}</span>
        <span className="text-[13px] text-muted">{line}</span>
      </div>
      {children}
    </div>
  );
}

/** The typed confirmation matches the account email (case and surrounding spaces ignored). */
export const confirmsEmail = (typed: string, email: string) =>
  typed.trim().toLowerCase() === email.toLowerCase();

function DeleteAccount({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const remove = useMutation({
    mutationFn: () => api.call(endpoints.deleteMe, { body: { confirm: typed.trim() } }),
    onSuccess: leaveForSignIn,
  });
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (confirmsEmail(typed, email)) remove.mutate();
  };
  /** Every way of closing (Cancel, Escape, ×) starts the next attempt from scratch. */
  const close = () => {
    setOpen(false);
    setTyped('');
    remove.reset();
  };

  return (
    <section id="delete" aria-label="Delete account" className={CARD}>
      <Row
        title="Delete account"
        line="Deletes your canvases, panes, keys and usage history for good. This can’t be undone."
      >
        <button
          type="button"
          className="min-h-10 rounded-pill px-3 text-sm font-bold text-danger hover:bg-danger-soft"
          onClick={() => {
            setOpen(true);
          }}
        >
          Delete account…
        </button>
      </Row>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) setOpen(true);
          else close();
        }}
        title="Delete your account?"
        ruled
      >
        <form onSubmit={submit} className="flex flex-col gap-4">
          {/* What is lost, in the danger colour (OQ-129). */}
          <p className="rounded-control bg-danger-soft px-3.5 py-3 text-sm font-bold text-danger">
            Everything in your account is deleted immediately and can&apos;t be recovered.
          </p>
          <Input
            label={`Type ${email} to confirm`}
            value={typed}
            autoComplete="off"
            onChange={(e) => {
              setTyped(e.target.value);
            }}
            {...(remove.isError ? { error: errorMessage(remove.error) } : {})}
          />
          <DialogBar>
            <span className="flex-1" />
            <Button onClick={close}>Cancel</Button>
            <Button
              type="submit"
              variant="danger"
              className="ml-1"
              disabled={!confirmsEmail(typed, email)}
              loading={remove.isPending}
            >
              Delete account
            </Button>
          </DialogBar>
        </form>
      </Dialog>
    </section>
  );
}

/** The Account section alone (`/account/details`, and beside the list at `/account`). */
export function AccountSection() {
  const me = useMe();
  const signOut = useSignOut();

  let body;
  if (me.isPending)
    body = (
      <div
        className="flex flex-col gap-3"
        role="progressbar"
        aria-busy="true"
        aria-label="Loading account"
      >
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
    );
  else if (me.isError)
    body = (
      <ErrorState
        message={errorMessage(me.error)}
        onRetry={() => {
          void me.refetch();
        }}
      />
    );
  else {
    const { user } = me.data;
    body = (
      <>
        <section aria-label="Your account" className={CARD}>
          <Row title={user.email} line="You sign in with this address" />
          <Row title="Email link or code" line="We email you a link and a 6-digit code each time" />
          <Row
            title="GitHub"
            line={
              user.githubLinked
                ? 'You can sign in with your GitHub account as well'
                : 'Not linked to this account'
            }
          >
            <span className="text-[13px] font-bold">
              {user.githubLinked ? 'Linked' : 'Not linked'}
            </span>
          </Row>
        </section>
        <section aria-label="This browser" className={CARD}>
          {/* OQ-152: kept in this browser only, so each of the user's browsers has its own. */}
          <Row title="Theme" line="Light, dark, or whatever this device is set to.">
            <ThemeSwitch full className="max-sm:w-full" />
          </Row>
          <Row title="This browser" line="Signing out here leaves your other browsers signed in.">
            <Button
              loading={signOut.isPending}
              onClick={() => {
                signOut.mutate();
              }}
            >
              Sign out
            </Button>
          </Row>
          {signOut.isError && (
            <p role="alert" className="px-5 pb-4 text-sm text-danger md:px-6">
              {errorMessage(signOut.error)}
            </p>
          )}
        </section>
        <DeleteAccount email={user.email} />
      </>
    );
  }
  return <div className="flex w-full max-w-2xl flex-col gap-4">{body}</div>;
}

/** `/account`: the sections, and beside them (from 1024px) the Account section. */
export function AccountView() {
  return (
    <SettingsShell section="account" index>
      <AccountSection />
    </SettingsShell>
  );
}
