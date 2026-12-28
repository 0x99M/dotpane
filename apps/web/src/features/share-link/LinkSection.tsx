'use client';
// The Share dialog's read-only link (FR-17.1): make one, copy it, choose blurring, replace it or
// turn it off. On Free it says links are a Pro feature. What a viewer can see is spelled out,
// because the link reaches anyone it is passed to (FR-17.5, OQ-103).
import type { CanvasShareState } from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';

import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { QUIET_ACTION } from '../../components/ui/Dialog.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { ShareColumn } from '../share/ShareColumn.tsx';
import { KeysChoice } from '../sharing/KeysChoice.tsx';
import { HEADING } from '../sharing/PeopleSection.tsx';

export const shareKey = (canvasId: string) => ['canvases', canvasId, 'share'] as const;
const linkKeysKey = (canvasId: string) => ['canvases', canvasId, 'share', 'keys'] as const;

export function LinkSection({ canvasId }: { canvasId: string }) {
  const client = useQueryClient();
  const state = useQuery({
    queryKey: shareKey(canvasId),
    queryFn: () => api.call(endpoints.getCanvasShare, { params: { id: canvasId } }),
  });
  const [status, setStatus] = useState('');
  const [confirmNew, setConfirmNew] = useState(false);
  const set = (next: CanvasShareState) => {
    client.setQueryData(shareKey(canvasId), next);
  };
  const create = useMutation({
    mutationFn: (blur: boolean) =>
      api.call(endpoints.createCanvasShare, { params: { id: canvasId }, body: { blur } }),
    onSuccess: (next) => {
      set(next);
      setConfirmNew(false);
      setStatus('Link ready.');
    },
    onError: (e) => {
      setStatus(errorMessage(e));
    },
  });
  const blur = useMutation({
    mutationFn: (value: boolean) =>
      api.call(endpoints.updateCanvasShare, { params: { id: canvasId }, body: { blur: value } }),
    onSuccess: set,
    onError: (e) => {
      setStatus(errorMessage(e));
    },
  });
  const remove = useMutation({
    mutationFn: () => api.call(endpoints.deleteCanvasShare, { params: { id: canvasId } }),
    onSuccess: () => {
      set({ share: null, available: state.data?.available ?? true });
      setStatus('The link is off. It no longer opens.');
    },
    onError: (e) => {
      setStatus(errorMessage(e));
    },
  });

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setStatus('Link copied.');
    } catch {
      setStatus('Couldn’t copy. Select the link and copy it.');
    }
  };

  const share = state.data?.share ?? null;
  // FR-20.3: whose keys the link's panes use; its own route, so the link's answer keeps its shape.
  const keys = useQuery({
    queryKey: linkKeysKey(canvasId),
    queryFn: () => api.call(endpoints.getLinkKeys, { params: { id: canvasId } }),
    enabled: share !== null,
  });
  const setKeys = useMutation({
    mutationFn: (value: 'owner' | 'viewer') =>
      api.call(endpoints.putLinkKeys, { params: { id: canvasId }, body: { keys: value } }),
    onSuccess: (next) => {
      client.setQueryData(linkKeysKey(canvasId), next);
      setStatus(
        next.keys === 'viewer'
          ? 'Viewers now sign in and use their own keys.'
          : 'The link now runs on your keys, without sign-in.',
      );
    },
    onError: (e) => {
      setStatus(errorMessage(e));
    },
  });
  const linkKeys = keys.data?.keys ?? 'owner';
  const busy = create.isPending || blur.isPending || remove.isPending || setKeys.isPending;

  // undefined: links aren't to be had (still loading, an error, or the plan); null: none made yet.
  const link = state.data?.available === true ? state.data.share : undefined;
  const live = (
    <p aria-live="polite" className="min-w-0 text-[13px] font-semibold">
      {status}
    </p>
  );
  // What the tab can do now, in the bar: make the link, or replace it, turn it off and open it.
  let bar: ReactNode;
  if (link === undefined) bar = status === '' ? undefined : live;
  else if (link === null)
    bar = (
      <>
        {live}
        <span className="flex-1" />
        <Button
          variant="primary"
          disabled={busy}
          onClick={() => {
            create.mutate(true);
          }}
        >
          Make a link
        </Button>
      </>
    );
  else
    bar = confirmNew ? (
      <>
        <Button
          size="sm"
          variant="primary"
          disabled={busy}
          onClick={() => {
            create.mutate(link.blur);
          }}
        >
          Make a new link
        </Button>
        <Button
          size="sm"
          onClick={() => {
            setConfirmNew(false);
          }}
        >
          Keep this one
        </Button>
        <span className="text-xs text-muted">The old link stops working.</span>
      </>
    ) : (
      <>
        <button
          type="button"
          disabled={busy}
          className={cx(QUIET_ACTION, 'text-danger disabled:opacity-45')}
          onClick={() => {
            remove.mutate();
          }}
        >
          Turn off
        </button>
        <button
          type="button"
          disabled={busy}
          className={cx(QUIET_ACTION, 'disabled:opacity-45')}
          onClick={() => {
            setConfirmNew(true);
          }}
        >
          New link
        </button>
        {live}
        <span className="flex-1" />
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClasses('secondary')}
        >
          Open
        </a>
      </>
    );

  return (
    <ShareColumn {...(bar === undefined ? {} : { bar })}>
      <section aria-labelledby="share-link" className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <h3 id="share-link" className={HEADING}>
            Read-only link
          </h3>
          {state.isPending ? (
            <p className="text-xs text-muted">Loading…</p>
          ) : state.isError ? (
            <p className="text-xs text-muted">{errorMessage(state.error)}</p>
          ) : !state.data.available ? (
            <p className="text-sm text-muted">
              Pro and up can share a live, read-only link to this canvas.{' '}
              <Link href="/account/plan" className="font-bold text-text underline">
                See plans
              </Link>
            </p>
          ) : (
            <p className="text-sm text-muted">
              Anyone with the link sees this canvas running, without signing in. They can’t change
              anything.
            </p>
          )}
        </div>
        {link !== undefined && link !== null && (
          <>
            <div className="flex items-center gap-2 rounded-control bg-surface-muted py-1.5 pr-1.5 pl-4">
              <input
                aria-label="Read-only link"
                readOnly
                value={link.url}
                onFocus={(e) => {
                  e.target.select();
                }}
                className="min-h-10 min-w-0 flex-1 bg-transparent font-mono text-[13px] outline-none"
              />
              <Button size="sm" variant="primary" onClick={() => void copy(link.url)}>
                Copy link
              </Button>
            </div>
            {keys.isSuccess && (
              <KeysChoice
                kind="link"
                value={linkKeys}
                disabled={busy}
                onChange={(value) => {
                  setKeys.mutate(value);
                }}
              />
            )}
            <p className="text-xs text-muted">
              {linkKeys === 'viewer'
                ? 'Viewers sign in, add their own keys and use their own plan’s calls. Panes can only read. Panes from the Marketplace aren’t shown.'
                : 'Viewers see the data your panes load. Their panes only repeat calls your own panes made in the last week, and those count toward your calls. Panes from the Marketplace aren’t shown.'}
            </p>
            <label className="flex cursor-pointer items-start gap-3 py-1.5">
              <span className="flex flex-1 flex-col">
                <span className="text-sm font-bold">Blur private values on the link</span>
                <span className="text-xs text-muted">
                  Hides values the panes mark private on screen. They still reach the viewer’s
                  browser, so it isn’t protection.
                </span>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="mt-1 h-5 w-5 accent-text"
                checked={link.blur}
                disabled={busy}
                onChange={(e) => {
                  blur.mutate(e.target.checked);
                }}
              />
            </label>
          </>
        )}
      </section>
    </ShareColumn>
  );
}
