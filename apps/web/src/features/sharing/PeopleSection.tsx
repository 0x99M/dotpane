'use client';
// The Share dialog's People tab (FR-20.1–FR-20.3): share this canvas read-only with saved groups
// and single addresses, choose whose keys its panes use, and stop sharing. Max and Ultra; on a
// lower plan it says what sharing with people is and where the plans are.
import type { PeopleShareState, ShareKeys } from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type SubmitEvent, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { ShareColumn } from '../share/ShareColumn.tsx';
import { KeysChoice, looksLikeEmail } from './KeysChoice.tsx';

export const peopleKey = (canvasId: string) => ['canvases', canvasId, 'people'] as const;
export const groupsKey = ['groups'] as const;

/** A tab's own heading in the Share dialog. */
export const HEADING = 'text-lg font-extrabold tracking-[-0.02em]';

interface Draft {
  keys: ShareKeys;
  blur: boolean;
  groupIds: string[];
  emails: string[];
}

const fromState = (state: PeopleShareState): Draft => ({
  keys: state.share?.keys ?? 'owner',
  blur: state.share?.blur ?? true,
  groupIds: state.share?.groupIds ?? [],
  emails: state.share?.emails ?? [],
});

export function PeopleSection({ canvasId }: { canvasId: string }) {
  const state = useQuery({
    queryKey: peopleKey(canvasId),
    queryFn: () => api.call(endpoints.getPeopleShare, { params: { id: canvasId } }),
  });
  const groups = useQuery({
    queryKey: groupsKey,
    queryFn: () => api.call(endpoints.groups),
    enabled: state.data?.available === true,
  });

  if (state.isPending)
    return (
      <ShareColumn>
        <p className="text-xs text-muted">Loading…</p>
      </ShareColumn>
    );
  if (state.isError)
    return (
      <ShareColumn>
        <p className="text-xs text-muted">{errorMessage(state.error)}</p>
      </ShareColumn>
    );
  if (!state.data.available)
    return (
      <ShareColumn
        {...(state.data.share === null ? {} : { bar: <StopSharing canvasId={canvasId} paused /> })}
      >
        <section aria-labelledby="share-people" className="flex flex-col gap-1.5">
          <h3 id="share-people" className={HEADING}>
            Share with people
          </h3>
          <p className="text-sm text-muted">
            Max and Ultra can share this canvas with people and groups, read-only. They can be on
            any plan, Free too.{' '}
            <Link href="/account/plan" className="font-bold text-text underline">
              See plans
            </Link>
          </p>
        </section>
      </ShareColumn>
    );
  return (
    <PeopleForm
      // Kept across saves and Stop sharing, so its message and the list stay.
      canvasId={canvasId}
      state={state.data}
      groups={groups.data?.groups ?? []}
    />
  );
}

function PeopleForm({
  canvasId,
  state,
  groups,
}: {
  canvasId: string;
  state: PeopleShareState;
  groups: { id: string; name: string; members: unknown[] }[];
}) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => fromState(state));
  const [address, setAddress] = useState('');
  const [addressError, setAddressError] = useState<string | undefined>();
  const [status, setStatus] = useState('');
  const saved = fromState(state);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved) || state.share === null;
  const save = useMutation({
    mutationFn: () => api.call(endpoints.putPeopleShare, { params: { id: canvasId }, body: draft }),
    onSuccess: (next) => {
      client.setQueryData(peopleKey(canvasId), next);
      setDraft(fromState(next));
      setStatus(
        state.share === null
          ? 'Shared. Everyone new gets an email.'
          : 'Saved. Anyone new gets an email.',
      );
    },
    onError: (e) => {
      setStatus(errorMessage(e));
    },
  });

  const add = (event: SubmitEvent) => {
    event.preventDefault();
    const email = address.trim().toLowerCase();
    if (!looksLikeEmail(email)) {
      setAddressError('Enter an email address.');
      return;
    }
    if (draft.emails.length >= state.maxPeople) {
      setAddressError(`Up to ${String(state.maxPeople)} people on your plan.`);
      return;
    }
    setAddressError(undefined);
    setAddress('');
    if (!draft.emails.includes(email)) setDraft({ ...draft, emails: [...draft.emails, email] });
  };

  const bar = (
    <>
      {state.share !== null && <StopSharing canvasId={canvasId} />}
      <p aria-live="polite" className="min-w-0 text-[13px] font-semibold">
        {status}
      </p>
      <span className="flex-1" />
      {state.share !== null && (
        <span className="text-xs text-muted">
          Shared with{' '}
          {state.share.people === 1 ? '1 person' : `${String(state.share.people)} people`}.
        </span>
      )}
      <Button
        variant="primary"
        loading={save.isPending}
        disabled={!dirty || (draft.emails.length === 0 && draft.groupIds.length === 0)}
        onClick={() => {
          save.mutate();
        }}
      >
        {state.share === null ? 'Share' : 'Save changes'}
      </Button>
    </>
  );

  return (
    <ShareColumn bar={bar}>
      <section aria-labelledby="share-people" className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <h3 id="share-people" className={HEADING}>
            Share with people
          </h3>
          <p className="text-sm text-muted">
            They see this canvas running and can’t change anything. They can be on any plan, and it
            doesn’t count toward their canvases. Panes from the Marketplace aren’t shown.
          </p>
        </div>

        <fieldset className="flex flex-col gap-1">
          <legend className="mb-2 text-[13px] font-bold">Groups</legend>
          {groups.length === 0 ? (
            <p className="text-xs text-muted">
              No groups yet.{' '}
              <Link href="/account/groups" className="font-bold text-text underline">
                Make a group
              </Link>{' '}
              to share with the same people again.
            </p>
          ) : (
            <>
              {groups.map((g) => (
                <label
                  key={g.id}
                  className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm"
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-text"
                    checked={draft.groupIds.includes(g.id)}
                    onChange={(e) => {
                      setDraft({
                        ...draft,
                        groupIds: e.target.checked
                          ? [...draft.groupIds, g.id]
                          : draft.groupIds.filter((id) => id !== g.id),
                      });
                    }}
                  />
                  <span className="font-semibold">{g.name}</span>
                  <span className="text-xs text-muted">
                    {g.members.length === 1 ? '1 person' : `${String(g.members.length)} people`}
                  </span>
                </label>
              ))}
              <Link href="/account/groups" className="text-xs font-bold underline">
                Manage groups
              </Link>
            </>
          )}
        </fieldset>

        <div className="flex flex-col gap-2">
          <form onSubmit={add} className="flex items-end gap-2">
            <Input
              label="People"
              inputMode="email"
              autoComplete="off"
              placeholder="name@example.com"
              className="min-w-0 flex-1"
              value={address}
              onChange={(e) => {
                setAddress(e.target.value);
              }}
              {...(addressError === undefined ? {} : { error: addressError })}
            />
            <Button type="submit" size="sm">
              Add
            </Button>
          </form>
          {draft.emails.length > 0 && (
            <ul aria-label="People added" className="flex flex-col gap-1">
              {draft.emails.map((email) => (
                <li
                  key={email}
                  className="flex min-h-10 items-center gap-2 rounded-control bg-surface-muted px-3 text-sm"
                >
                  <span className="min-w-0 flex-1 truncate">{email}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ${email}`}
                    onClick={() => {
                      setDraft({ ...draft, emails: draft.emails.filter((e) => e !== email) });
                    }}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <KeysChoice
          kind="people"
          value={draft.keys}
          onChange={(keys) => {
            setDraft({ ...draft, keys });
          }}
        />

        <label className="flex cursor-pointer items-start gap-3 py-1.5">
          <span className="flex flex-1 flex-col">
            <span className="text-sm font-bold">Blur private values</span>
            <span className="text-xs text-muted">
              Hides values the panes mark private on their screens. They still reach their browser,
              so it isn’t protection.
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="mt-1 h-5 w-5 accent-text"
            checked={draft.blur}
            onChange={(e) => {
              setDraft({ ...draft, blur: e.target.checked });
            }}
          />
        </label>
      </section>
    </ShareColumn>
  );
}

function StopSharing({ canvasId, paused = false }: { canvasId: string; paused?: boolean }) {
  const client = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const stop = useMutation({
    mutationFn: () => api.call(endpoints.deletePeopleShare, { params: { id: canvasId } }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: peopleKey(canvasId) });
    },
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      {paused && (
        <p className="w-full text-xs text-muted">
          It’s shared with people, paused while you’re on this plan. Nothing was deleted.
        </p>
      )}
      {confirm ? (
        <>
          <Button
            size="sm"
            variant="danger"
            loading={stop.isPending}
            onClick={() => {
              stop.mutate();
            }}
          >
            Stop sharing
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setConfirm(false);
            }}
          >
            Keep sharing
          </Button>
          <span className="text-xs text-muted">Everyone loses it at once.</span>
        </>
      ) : (
        <Button
          size="sm"
          onClick={() => {
            setConfirm(true);
          }}
        >
          Stop sharing…
        </Button>
      )}
      {stop.isError && (
        <p role="alert" className="w-full text-xs text-danger">
          {errorMessage(stop.error)}
        </p>
      )}
    </div>
  );
}
