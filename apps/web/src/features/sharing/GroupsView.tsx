'use client';
// Settings → People and groups (FR-20.2; OQ-116, screen 18; `revamp/SettingsSections.dc.html`).
// An owner's saved groups of addresses to share canvases with: each a card with how many people
// it has and which canvases it sees, its people as chips ("opened" or "not opened yet"; never
// whether they have an account), and a box that takes several addresses at once. "New group" is
// a button. Max keeps 5 groups of 25, Ultra 20 of 100. Changing a group changes every canvas
// shared with it.
import type { ShareGroup } from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type SubmitEvent, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Dialog, DialogBar } from '../../components/ui/Dialog.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { Textarea } from '../../components/ui/Textarea.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { SettingsShell } from '../account/SettingsShell.tsx';
import { looksLikeEmail } from './KeysChoice.tsx';
import { groupsKey } from './PeopleSection.tsx';

const CARD = 'rounded-card bg-surface shadow-card';
const LINK =
  'font-bold underline decoration-border-strong underline-offset-2 hover:decoration-text';

/** Addresses typed one per line, or separated by commas or spaces. */
export function parseAddresses(text: string): { emails: string[]; bad: string[] } {
  const parts = text
    .split(/[\s,;]+/u)
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p !== '');
  const emails = [...new Set(parts.filter(looksLikeEmail))];
  return { emails, bad: parts.filter((p) => !looksLikeEmail(p)) };
}

/** "Server status", "Server status and Launch plan", "Server status, Launch plan and 2 more". */
export function namesText(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0] ?? ''} and ${names[1] ?? ''}`;
  return `${names[0] ?? ''}, ${names[1] ?? ''} and ${String(names.length - 2)} more`;
}

export function GroupsView() {
  const groups = useQuery({ queryKey: groupsKey, queryFn: () => api.call(endpoints.groups) });
  // Which canvases each group sees. The cards don't wait for it.
  const seen = useQuery({
    queryKey: [...groupsKey, 'canvases'],
    queryFn: () => api.call(endpoints.groupCanvases),
    retry: false,
  });
  const [creating, setCreating] = useState(false);

  let body;
  if (groups.isPending) body = <Skeleton className="h-40" />;
  else if (groups.isError)
    body = (
      <ErrorState message={errorMessage(groups.error)} onRetry={() => void groups.refetch()} />
    );
  else {
    const { available, maxGroups, maxPeople } = groups.data;
    const list = groups.data.groups;
    const canvasesOf = new Map((seen.data?.groups ?? []).map((g) => [g.groupId, g.canvases]));
    const full = list.length >= maxGroups;
    const people = new Set(list.flatMap((g) => g.members.map((m) => m.email))).size;
    body = (
      <>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="max-w-xl text-sm text-muted">
            A group is a list of people you share canvases with, read-only. They don’t see each
            other; they see your email address.
          </p>
          {available && (
            <Button
              variant="primary"
              size="sm"
              disabled={full}
              title={
                full
                  ? `You have ${String(maxGroups)} groups, the most on your plan. Delete one to make another.`
                  : undefined
              }
              onClick={() => {
                setCreating(true);
              }}
            >
              New group
            </Button>
          )}
        </div>
        {!available && (
          <section className={`${CARD} flex flex-col gap-2 p-5 md:p-6`}>
            <h2 className="text-base font-extrabold">Groups are on Max and Ultra</h2>
            <p className="text-sm text-muted">
              Save the people you share canvases with, read-only. Max keeps 5 groups of 25 people;
              Ultra 20 of 100. The people can be on any plan, Free too.
            </p>
            <Link href="/account/plan" className={`${LINK} self-start text-sm`}>
              See the plans
            </Link>
          </section>
        )}
        {available && list.length === 0 && (
          <p className={`${CARD} p-5 text-sm text-muted md:p-6`}>
            No group yet. Make one for the people you share with often: a team, a family, your
            investors.
          </p>
        )}
        {list.map((g) => (
          <GroupCard
            key={g.id}
            group={g}
            // Once the answer is here, a group it doesn't name sees no canvas.
            canvases={seen.isSuccess ? (canvasesOf.get(g.id) ?? []).map((c) => c.name) : undefined}
            editable={available}
            maxPeople={maxPeople}
          />
        ))}
        {available && (
          <p className="text-[13px] text-muted">
            {list.length} of {maxGroups} groups · {people} {people === 1 ? 'person' : 'people'} in
            them, up to {maxPeople} a group
            {full && maxGroups < 20 ? ' (Ultra keeps 20 groups of 100)' : ''}. To share a canvas
            with a group, open the canvas and choose Share, then People.
          </p>
        )}
        <NewGroupDialog open={creating} onOpenChange={setCreating} maxPeople={maxPeople} />
      </>
    );
  }

  return (
    <SettingsShell section="groups">
      <div className="flex w-full max-w-3xl flex-col gap-4">{body}</div>
    </SettingsShell>
  );
}

function NewGroupDialog({
  open,
  onOpenChange,
  maxPeople,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  maxPeople: number;
}) {
  const client = useQueryClient();
  const [name, setName] = useState('');
  const [addresses, setAddresses] = useState('');
  const [error, setError] = useState<string | undefined>();
  const close = () => {
    onOpenChange(false);
    setName('');
    setAddresses('');
    setError(undefined);
  };
  const create = useMutation({
    mutationFn: (emails: string[]) =>
      api.call(endpoints.createGroup, { body: { name: name.trim(), emails } }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: groupsKey });
      close();
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const { emails, bad } = parseAddresses(addresses);
    if (name.trim() === '') {
      setError('Give the group a name.');
      return;
    }
    if (bad.length > 0) {
      setError(`Not an email address: ${bad.slice(0, 3).join(', ')}`);
      return;
    }
    if (emails.length > maxPeople) {
      setError(`Up to ${String(maxPeople)} people a group.`);
      return;
    }
    setError(undefined);
    create.mutate(emails);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else close();
      }}
      title="New group"
      ruled
      description="Nothing is shared yet: a group sees a canvas once you share that canvas with it."
    >
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Input
          label="Name"
          value={name}
          maxLength={60}
          autoFocus
          placeholder="Ops team"
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
        <Textarea
          label="People"
          hint={`Email addresses, one per line or with commas. Up to ${String(maxPeople)}.`}
          rows={3}
          value={addresses}
          onChange={(e) => {
            setAddresses(e.target.value);
          }}
        />
        {error !== undefined && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <DialogBar>
          <span className="flex-1" />
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" loading={create.isPending}>
            Make group
          </Button>
        </DialogBar>
      </form>
    </Dialog>
  );
}

function GroupCard({
  group,
  canvases,
  editable,
  maxPeople,
}: {
  group: ShareGroup;
  /** The canvases it sees, by name; undefined until they are known. */
  canvases: readonly string[] | undefined;
  editable: boolean;
  maxPeople: number;
}) {
  const client = useQueryClient();
  const [address, setAddress] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const emails = group.members.map((m) => m.email);
  const update = useMutation({
    mutationFn: (next: string[]) =>
      api.call(endpoints.updateGroup, { params: { id: group.id }, body: { emails: next } }),
    onSuccess: () => {
      setAddress('');
      setError(undefined);
      void client.invalidateQueries({ queryKey: groupsKey });
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });
  const remove = useMutation({
    mutationFn: () => api.call(endpoints.deleteGroup, { params: { id: group.id } }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: groupsKey });
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });
  // Several addresses at once: one per line, or with commas or spaces.
  const add = (event: SubmitEvent) => {
    event.preventDefault();
    const typed = parseAddresses(address);
    if (typed.bad.length > 0) {
      setError(`Not an email address: ${typed.bad.slice(0, 3).join(', ')}`);
      return;
    }
    const fresh = typed.emails.filter((e) => !emails.includes(e));
    if (typed.emails.length === 0) {
      setError('Enter an email address.');
      return;
    }
    if (fresh.length === 0) {
      setError('Already in the group.');
      return;
    }
    if (emails.length + fresh.length > maxPeople) {
      setError(
        `${group.name} can have ${String(maxPeople)} people, the most on your plan.${maxPeople < 100 ? ' Remove someone or move to Ultra (up to 100).' : ''}`,
      );
      return;
    }
    update.mutate([...emails, ...fresh]);
  };
  const count = emails.length === 1 ? '1 person' : `${String(emails.length)} people`;
  const sees =
    canvases === undefined
      ? ''
      : canvases.length === 0
        ? ' · no canvas shared with it yet'
        : ` · sees ${namesText(canvases)}`;

  return (
    <section aria-label={group.name} className={`${CARD} flex flex-col gap-3 p-5 md:p-6`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-base font-extrabold">{group.name}</h2>
        <p className="text-[13px] text-muted">
          {count}
          {sees}
        </p>
      </div>
      {group.members.length === 0 ? (
        <p className="text-sm text-muted">Nobody in it yet.</p>
      ) : (
        <ul aria-label={`People in ${group.name}`} className="flex flex-wrap gap-1.5">
          {group.members.map((m) => (
            <li
              key={m.email}
              className="flex min-h-9 max-w-full items-center gap-2 rounded-pill bg-surface-muted py-1 pr-1 pl-3.5 text-[13px]"
            >
              <span className="min-w-0 truncate font-semibold">{m.email}</span>
              <span className={cx('whitespace-nowrap', m.opened ? 'text-success' : 'text-muted')}>
                {m.opened ? 'opened' : 'not opened yet'}
              </span>
              {editable ? (
                <button
                  type="button"
                  aria-label={`Remove ${m.email}`}
                  disabled={update.isPending}
                  className="grid size-7 shrink-0 place-items-center rounded-pill text-muted hover:bg-border hover:text-text disabled:opacity-45"
                  onClick={() => {
                    update.mutate(emails.filter((e) => e !== m.email));
                  }}
                >
                  <Icon name="close" size={14} />
                </button>
              ) : (
                <span className="w-2" />
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <>
          <form onSubmit={add} className="flex items-end gap-2">
            <Input
              label={`Add people to ${group.name}`}
              hideLabel
              autoComplete="off"
              placeholder="name@example.com, another@example.com"
              className="min-w-0 flex-1"
              value={address}
              onChange={(e) => {
                setAddress(e.target.value);
              }}
            />
            <Button type="submit" size="sm" loading={update.isPending}>
              Add
            </Button>
          </form>
          <p className="text-xs text-muted">
            Adding someone shares every canvas this group has, and they get an email. Removing them
            takes it away at once.
          </p>
        </>
      )}
      {error !== undefined && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {confirmDelete ? (
          <>
            <Button
              size="sm"
              variant="danger"
              loading={remove.isPending}
              onClick={() => {
                remove.mutate();
              }}
            >
              Delete group
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setConfirmDelete(false);
              }}
            >
              Keep it
            </Button>
            <span className="text-xs text-muted">
              Canvases shared with it stop being shared with its people.
            </span>
          </>
        ) : (
          <button
            type="button"
            className="min-h-9 rounded-pill px-2.5 text-[13px] font-bold text-muted hover:bg-surface-muted hover:text-text"
            onClick={() => {
              setConfirmDelete(true);
            }}
          >
            Delete group…
          </button>
        )}
      </div>
    </section>
  );
}
