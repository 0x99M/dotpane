'use client';
// The OAuth consent page (FR-14.6, SEC-25; OQ-116, screen 21): an AI agent such as Claude or
// ChatGPT sends the user here to connect to Dotpane. The page's own words say "agent", never "MCP". The page names the app and where the browser goes back to
// (the redirect URI's host, as the MCP spec requires), lets the user choose read only or read
// and build, and needs Max to allow. Nothing is granted without the user's choice, and the
// browser only ever goes back to an address the app registered (the api checks it).
import { useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';

import { Badge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card } from '../../components/ui/Card.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { cx } from '../../components/ui/cx.ts';
import { api, endpoints, errorMessage, isApiError } from '../../lib/api/index.ts';
import { leaveFor } from '../../lib/session.ts';
import { forgetAuthorize, rememberAuthorize } from './oauth-return.ts';

const PARAMS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'code_challenge',
  'code_challenge_method',
  'state',
  'scope',
  'resource',
] as const;

const CAN = [
  'See your canvases, your panes and Gallery panes',
  'See the names of your keys and where they may be sent',
];
const CAN_BUILD = 'Make canvases and panes, and change panes and their settings';
const CANNOT = ['See a key’s value, change your keys or attach them to panes', 'Delete anything'];

function AccessCard({
  checked,
  disabled = false,
  title,
  text,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  title: string;
  text: string;
  onChange: () => void;
}) {
  return (
    <label
      className={cx(
        'flex flex-1 basis-56 gap-3 rounded-row border-2 p-3.5',
        checked ? 'border-text' : 'border-border',
        disabled ? 'opacity-60' : 'cursor-pointer',
      )}
    >
      <input
        type="radio"
        name="access"
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="mt-0.5 h-5 w-5 shrink-0 accent-text"
      />
      <span className="flex flex-col gap-0.5">
        <span className="text-sm font-bold">{title}</span>
        <span className="text-xs text-muted">{text}</span>
      </span>
    </label>
  );
}

function Marked({ mark, tone, items }: { mark: string; tone: string; items: readonly string[] }) {
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {items.map((t) => (
        <li key={t} className="flex gap-2">
          <span aria-hidden="true" className={cx('w-4 shrink-0 text-center font-extrabold', tone)}>
            {mark}
          </span>
          <span>{t}</span>
        </li>
      ))}
    </ul>
  );
}

export function ConsentView() {
  const search = useSearchParams();
  const params = useMemo(() => {
    const out: Partial<Record<(typeof PARAMS)[number], string>> = {};
    for (const key of PARAMS) {
      const value = search.get(key);
      if (value !== null) out[key] = value;
    }
    return out;
  }, [search]);
  // LR-61: read only unless the person chooses more.
  const [access, setAccess] = useState<'read' | 'build'>('read');

  // Remembered first: if the session has ended, the app goes to sign-in and `/` comes back here.
  useEffect(() => {
    rememberAuthorize(`${window.location.pathname}${window.location.search}`);
  }, []);

  const request = useQuery({
    queryKey: ['oauth-authorize', params],
    queryFn: () => api.call(endpoints.oauthAuthorizeRequest, { query: params }),
    retry: false,
  });
  const decide = useMutation({
    mutationFn: (decision: 'allow' | 'deny') =>
      api.call(endpoints.oauthAuthorize, {
        body: { params, decision, access: decision === 'deny' ? 'read' : chosen },
      }),
    onSuccess: (result) => {
      forgetAuthorize();
      leaveFor(result.redirect);
    },
  });

  const data = request.data;
  // LR-60: an error the app must hear about is shown first, never followed by itself: the
  // address is one a stranger may have registered, and a signed-in browser would go there.
  useEffect(() => {
    if (data?.redirect !== null && data?.redirect !== undefined) forgetAuthorize();
  }, [data]);
  // A read-only request can only be allowed as read only.
  const chosen = data?.redirect === null && data.maxAccess === 'read' ? 'read' : access;

  let body;
  if (request.isError)
    body = isApiError(request.error, 'VALIDATION_FAILED') ? (
      <Card title="This link can’t be used">
        <p className="text-sm text-muted">
          {errorMessage(request.error)} Start connecting again from the app you came from.
        </p>
      </Card>
    ) : (
      <ErrorState
        message={errorMessage(request.error)}
        onRetry={() => {
          void request.refetch();
        }}
      />
    );
  else if (data === undefined) body = <Skeleton className="h-72" />;
  else if (data.redirect !== null) {
    const back = data.redirect;
    body = (
      <Card title="This request can’t be completed">
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted">
            The app asked for something Dotpane can’t allow. Nothing was connected.
          </p>
          <div className="flex justify-end">
            <Button
              onClick={() => {
                leaveFor(back);
              }}
            >
              Back to {new URL(back).host}
            </Button>
          </div>
        </div>
      </Card>
    );
  } else {
    const { client, maxAccess, onMax } = data;
    body = (
      <section className="flex flex-col gap-5 rounded-card bg-surface p-6 shadow-card md:p-7">
        <div className="flex items-center gap-3.5">
          <span
            aria-hidden="true"
            className="grid size-12 shrink-0 place-items-center rounded-row bg-surface-muted text-lg font-extrabold text-muted"
          >
            {client.name.trim().charAt(0).toUpperCase()}
          </span>
          <h1 className="min-w-0 text-2xl font-extrabold tracking-tight break-words">
            Let {client.name} use your Dotpane?
          </h1>
        </div>
        <p className="rounded-row bg-warning-soft px-3.5 py-3 text-sm">
          <strong>Dotpane hasn’t checked this app.</strong> “{client.name}” is the name it gave
          itself. It lives at <strong className="break-all">{client.redirectHost}</strong>. Allow it
          only if you started this yourself.
        </p>

        <fieldset>
          <legend className="sr-only">What it may do</legend>
          <div className="flex flex-wrap gap-2.5">
            <AccessCard
              checked={chosen === 'read'}
              title="Look only"
              text="It can read, not change anything."
              onChange={() => {
                setAccess('read');
              }}
            />
            <AccessCard
              checked={chosen === 'build'}
              disabled={maxAccess !== 'build'}
              title="Look and build"
              text={
                maxAccess === 'build'
                  ? 'It can also make and change canvases and panes.'
                  : 'The app asked to look only.'
              }
              onChange={() => {
                setAccess('build');
              }}
            />
          </div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <h2 className="mb-2 text-sm font-bold">It can</h2>
            <Marked
              mark="✓"
              tone="text-success"
              items={[...CAN, ...(chosen === 'build' ? [CAN_BUILD] : [])]}
            />
          </div>
          <div>
            <h2 className="mb-2 text-sm font-bold">It never can</h2>
            <Marked mark="✕" tone="text-danger" items={CANNOT} />
          </div>
        </div>

        <p className="text-sm text-muted">
          It works as you for 30 days, or until you disconnect it in Settings, under AI agents.
          After you choose, you go back to{' '}
          <strong className="break-all text-text">{client.redirectHost}</strong>.
        </p>

        {!onMax && (
          <p role="status" className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone="accent">Max</Badge>
            Connecting AI agents is on the Max plan.
            <Link href="/account/plan" className="font-semibold underline underline-offset-2">
              See the plans
            </Link>
          </p>
        )}
        {decide.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(decide.error)}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            loading={decide.isPending && decide.variables === 'deny'}
            onClick={() => {
              decide.mutate('deny');
            }}
          >
            Don’t allow
          </Button>
          <Button
            variant="primary"
            disabled={!onMax}
            loading={decide.isPending && decide.variables === 'allow'}
            onClick={() => {
              decide.mutate('allow');
            }}
          >
            Allow
          </Button>
        </div>
      </section>
    );
  }

  return <div className="w-full max-w-xl">{body}</div>;
}
