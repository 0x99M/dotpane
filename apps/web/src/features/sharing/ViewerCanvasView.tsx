'use client';
// A canvas shared with the signed-in user, at /s/<id> (FR-20.4–FR-20.10). Read-only, laid out and
// running as on the owner's screen. On the owner's keys it works at once; on the viewer's own,
// the Add your keys panel comes first, and again whenever the panes can reach a new host.
import type { SharedCanvas, ViewerCanvas } from '@dotpane/shared';
import { FREE_ONCE } from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DropdownMenu as M } from 'radix-ui';
import { useMemo, useState } from 'react';

import { Badge } from '../../components/ui/Badge.tsx';
import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { Select } from '../../components/ui/Select.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { api, endpoints, errorMessage, isApiError } from '../../lib/api/index.ts';
import { NARROW_QUERY, useMediaQuery } from '../../lib/dom-hooks.ts';
import { useMe } from '../../lib/hooks.ts';
import { secretsKey } from '../secrets/keys.ts';
import { createReadOnlyHostApi } from '../share-link/share-host-api.ts';
import { SharedBoard, SharedTv, type ShareSource } from '../share-link/SharedCanvasView.tsx';
import {
  LeaveDialog,
  ownerName,
  SHARE_MENU,
  SHARE_MENU_ITEM,
  sharedWithMeKey,
} from './SharedWithYou.tsx';
import { InTheWay, SharedNotice } from './SharedNotice.tsx';

export const viewerKey = (id: string) => ['shared', id] as const;

function useViewerSource(id: string, minRefreshSeconds: number): ShareSource {
  return useMemo(
    () => ({
      key: ['shared', id, minRefreshSeconds],
      runtime: (instanceId: string) =>
        api.call(endpoints.viewerRuntime, { params: { id, instanceId } }),
      view: () => api.call(endpoints.viewerView, { params: { id } }),
      hostApi: createReadOnlyHostApi((body) =>
        api.call(endpoints.viewerProxy, { params: { id }, body }),
      ),
      minRefreshSeconds,
      hiddenNote: 'Panes from the Marketplace aren’t shown on a shared canvas.',
    }),
    [id, minRefreshSeconds],
  );
}

function useViewerCanvas(id: string) {
  const client = useQueryClient();
  return useQuery({
    queryKey: viewerKey(id),
    queryFn: async () => {
      const view = await api.call(endpoints.viewerCanvas, { params: { id } });
      // Opening it clears its "New" in the sidebar.
      void client.invalidateQueries({ queryKey: sharedWithMeKey });
      return view;
    },
    retry: (count, error) => !(isApiError(error) && error.status < 500) && count < 2,
  });
}

/** Seconds as the plan's refresh floor reads: "30 s", "5 min". */
const every = (seconds: number) =>
  seconds % 60 === 0 ? `${String(seconds / 60)} min` : `${String(seconds)} s`;

export function ViewerCanvasView({ id }: { id: string }) {
  const view = useViewerCanvas(id);
  const [changingKeys, setChangingKeys] = useState(false);
  const narrow = useMediaQuery(NARROW_QUERY);

  if (view.isPending)
    return (
      <div className="p-6">
        <Skeleton className="h-64" />
      </div>
    );
  if (view.isError)
    return (
      <div className="p-4 md:p-6">
        {isApiError(view.error) && view.error.status === 404 ? (
          <InTheWay
            mark="–"
            title="You don’t have access"
            text="The owner stopped sharing it with you, or you left it. Your keys are still in Keys."
            action={{ label: 'Shared with you', href: '/shared' }}
          />
        ) : (
          <ErrorState
            title="This canvas couldn’t be loaded."
            message={errorMessage(view.error)}
            onRetry={() => void view.refetch()}
          />
        )}
      </div>
    );

  const data = view.data;
  const needsKeys = data.keys === 'viewer' && (!data.keysReady || changingKeys);
  const running = !data.paused && data.canvas !== null && !needsKeys;
  return (
    <div className="flex min-h-full flex-col gap-2 p-3 md:p-4">
      <ViewerHeader
        data={data}
        {...(running && data.keys === 'viewer'
          ? {
              onChangeKeys: () => {
                setChangingKeys(true);
              },
            }
          : {})}
      />
      {data.paused || data.canvas === null ? (
        <InTheWay
          mark="Ⅱ"
          title="This canvas is paused"
          text={`${ownerName(data.ownerEmail)}’s plan no longer includes ${
            data.kind === 'people' ? 'sharing with people' : 'read-only links'
          }. Nothing was deleted; it comes back when they’re on a plan that has it.`}
        />
      ) : needsKeys ? (
        <AddKeys
          id={id}
          data={data}
          onDone={() => {
            setChangingKeys(false);
          }}
        />
      ) : (
        <>
          <SharedNotice className="px-2" lead={whoseData(data, narrow)} />
          <Board id={id} data={data} canvas={data.canvas} />
        </>
      )}
    </div>
  );
}

/**
 * One line on whose data the panes show, and whether private values are blurred. `short`, for a
 * phone, says only whose data it is: the canvas should start near the top there, and a blurred
 * pane says so itself.
 */
export function whoseData(data: ViewerCanvas, short = false): string {
  const owner = ownerName(data.ownerEmail);
  if (short)
    return data.keys === 'owner'
      ? `${owner}’s data, refreshed about once a minute.`
      : 'Loaded with your own keys.';
  const whose =
    data.keys === 'owner'
      ? `You see what ${owner === 'The owner' ? 'the owner’s' : `${owner}’s`} panes load, refreshed about once a minute.`
      : 'The panes load with your own keys, within your plan’s limits.';
  return data.canvas?.blur === true ? `${whose} ${owner} chose to blur private values.` : whose;
}

function Board({ id, data, canvas }: { id: string; data: ViewerCanvas; canvas: SharedCanvas }) {
  const source = useViewerSource(id, data.minRefreshSeconds);
  return <SharedBoard source={source} data={canvas} />;
}

/** One line: the name, that it is read-only, who it is from, TV mode, and the rest in a menu. */
function ViewerHeader({ data, onChangeKeys }: { data: ViewerCanvas; onChangeKeys?: () => void }) {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const name = data.canvas?.name ?? 'Shared canvas';
  return (
    // On a phone: the name, "Read-only" and the menu in one row, who it is from under them.
    <header className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 px-2 md:gap-y-1.5">
      <h1 className="min-w-0 flex-1 truncate text-xl font-extrabold tracking-tight md:flex-none md:text-2xl">
        {name}
      </h1>
      <span className="rounded-pill bg-surface px-2.5 py-0.5 text-xs font-bold text-muted shadow-card">
        Read-only
      </span>
      {data.ownerEmail !== null && (
        <span className="order-last min-w-0 basis-full truncate text-sm text-muted md:order-none md:basis-auto">
          from {data.ownerEmail}
        </span>
      )}
      <span className="ml-auto flex items-center gap-1.5">
        {!data.paused && (
          <a
            href={`/tv/shared/${data.id}`}
            className={`${buttonClasses('secondary', 'sm')} max-md:hidden`}
          >
            TV mode
          </a>
        )}
        <M.Root>
          <M.Trigger asChild>
            <button
              type="button"
              aria-label={`More for ${name}`}
              className="grid size-10 place-items-center rounded-pill text-muted hover:bg-surface hover:text-text"
            >
              <Icon name="more" />
            </button>
          </M.Trigger>
          <M.Portal>
            <M.Content align="end" sideOffset={6} className={SHARE_MENU}>
              {/* On a phone TV mode is here, not in the header. */}
              {!data.paused && (
                <M.Item asChild>
                  <a href={`/tv/shared/${data.id}`} className={`${SHARE_MENU_ITEM} md:hidden`}>
                    Open in TV mode
                  </a>
                </M.Item>
              )}
              {onChangeKeys !== undefined && (
                <M.Item className={SHARE_MENU_ITEM} onSelect={onChangeKeys}>
                  Change your keys
                </M.Item>
              )}
              <M.Item
                className={SHARE_MENU_ITEM}
                onSelect={() => {
                  setLeaving(true);
                }}
              >
                Leave…
              </M.Item>
            </M.Content>
          </M.Portal>
        </M.Root>
      </span>
      <LeaveDialog
        share={leaving ? { id: data.id, name, ownerEmail: data.ownerEmail } : undefined}
        onOpenChange={setLeaving}
        onLeft={() => {
          router.push('/shared');
        }}
      />
    </header>
  );
}

/** A free secret name for a slot: the slot's own, or with _2, _3… after it. */
export function secretNameFor(slot: string, taken: ReadonlySet<string>): string {
  if (!taken.has(slot)) return slot;
  for (let n = 2; ; n++) {
    const suffix = `_${String(n)}`;
    const name = `${slot.slice(0, 64 - suffix.length)}${suffix}`;
    if (!taken.has(name)) return name;
  }
}

const NEW = '__new__';

/**
 * Add your keys (FR-20.5, FR-20.6): one of the viewer's secrets per slot, the hosts the panes can
 * reach (new ones marked), and the viewer's own plan's limits. Nothing runs until they choose.
 */
function AddKeys({ id, data, onDone }: { id: string; data: ViewerCanvas; onDone: () => void }) {
  const client = useQueryClient();
  const me = useMe();
  const secrets = useQuery({
    queryKey: secretsKey,
    queryFn: () => api.call(endpoints.listSecrets),
  });
  const [chosen, setChosen] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      data.slots.filter((s) => s.secretId !== null).map((s) => [s.slot, s.secretId ?? '']),
    ),
  );
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | undefined>();
  const review = data.slots.every((s) => s.secretId !== null) && data.newHosts.length > 0;

  const create = useMutation({
    mutationFn: async (slot: string) => {
      const need = data.slots.find((s) => s.slot === slot);
      const taken = new Set((secrets.data ?? []).map((s) => s.name));
      return api.call(endpoints.createSecret, {
        body: {
          name: secretNameFor(slot, taken),
          value: values[slot] ?? '',
          allowedHosts: need?.hosts ?? [],
        },
      });
    },
    onSuccess: (secret, slot) => {
      setChosen((c) => ({ ...c, [slot]: secret.id }));
      setValues((v) => ({ ...v, [slot]: '' }));
      setError(undefined);
      void client.invalidateQueries({ queryKey: secretsKey });
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });
  const save = useMutation({
    mutationFn: () =>
      api.call(endpoints.putViewerKeys, {
        params: { id },
        body: {
          keys: Object.entries(chosen)
            .filter(([, secretId]) => secretId !== '' && secretId !== NEW)
            .map(([slot, secretId]) => ({ slot, secretId })),
          hosts: data.hosts,
        },
      }),
    onSuccess: (next) => {
      client.setQueryData(viewerKey(id), next);
      onDone();
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });

  const ready = data.slots.every((s) => {
    const value = chosen[s.slot];
    return value !== undefined && value !== '' && value !== NEW;
  });
  const options = [
    { value: '', label: 'Choose a key…' },
    ...(secrets.data ?? []).map((s) => ({ value: s.id, label: `${s.name} · ${s.hint}` })),
    { value: NEW, label: 'Add a new key…', action: true },
  ];
  const limits = me.data?.limits;
  const used = secrets.data?.length ?? 0;
  const newHosts = new Set(data.newHosts);

  return (
    <section
      aria-labelledby="add-keys"
      className="flex max-w-3xl flex-col gap-5 rounded-card bg-surface p-5 shadow-card md:p-6"
    >
      <div className="flex flex-col gap-1">
        <h2 id="add-keys" className="text-xl font-extrabold">
          {review
            ? 'Review what changed'
            : `Add your keys to see “${data.canvas?.name ?? 'this canvas'}”`}
        </h2>
        <p className="text-sm text-muted">
          {review
            ? 'The panes can now reach a host you haven’t approved. Your keys aren’t used until you look at it.'
            : `${ownerName(data.ownerEmail)} set this canvas to use each viewer’s own keys. Pick one of yours for each one it needs. The panes can only read with them, and a key’s value never leaves Dotpane’s servers.`}
        </p>
      </div>

      {data.slots.length > 0 && (
        <ul className="flex flex-col gap-4">
          {data.slots.map((s) => (
            <li
              key={s.slot}
              className="flex flex-col gap-2 rounded-control border border-border p-3"
            >
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-mono text-sm font-bold">{s.slot}</span>
                <span className="text-xs text-muted">used by {s.panes.join(', ')}</span>
              </div>
              <p className="text-xs text-muted">Sent only to {s.hosts.join(', ') || 'no host'}.</p>
              <Select
                label={`Key for ${s.slot}`}
                hideLabel
                options={options}
                value={chosen[s.slot] ?? ''}
                onValueChange={(value) => {
                  setChosen((c) => ({ ...c, [s.slot]: value }));
                }}
              />
              {chosen[s.slot] === NEW && (
                <div className="flex items-end gap-2">
                  <Input
                    label={`Value for ${s.slot}`}
                    type="password"
                    autoComplete="off"
                    className="min-w-0 flex-1"
                    value={values[s.slot] ?? ''}
                    onChange={(e) => {
                      setValues((v) => ({ ...v, [s.slot]: e.target.value }));
                    }}
                  />
                  <Button
                    size="sm"
                    loading={create.isPending && create.variables === s.slot}
                    disabled={(values[s.slot] ?? '') === ''}
                    onClick={() => {
                      create.mutate(s.slot);
                    }}
                  >
                    Save key
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {limits !== undefined && (
        <p className="text-xs text-muted">
          Your plan holds {limits.secretsPerUser} keys; you have {used}. Calls count toward your
          plan:{' '}
          {me.data?.plan === 'free'
            ? `${FREE_ONCE.callsWithKeys.toLocaleString('en')} with a key, once`
            : `${limits.proxyMonthly.toLocaleString('en')} a month`}
          , and panes refresh at most every {every(data.minRefreshSeconds)}.{' '}
          <Link href="/account/plan" className="font-bold text-text underline">
            See plans
          </Link>
        </p>
      )}

      <div className="flex flex-col gap-2">
        <h3 className="text-[13px] font-bold">Where your data can go</h3>
        <p className="text-xs text-muted">
          The panes can only load from and send to these. If that list ever grows, your keys stop
          being used until you approve it.
        </p>
        <ul aria-label="Hosts the panes can reach" className="flex flex-wrap gap-2">
          {data.hosts.map((h) => (
            <li
              key={h}
              className="flex items-center gap-1.5 rounded-pill bg-surface-muted px-3 py-1 text-xs font-semibold"
            >
              {h}
              {newHosts.has(h) && review && <Badge tone="warning">New</Badge>}
            </li>
          ))}
          {data.hosts.length === 0 && <li className="text-xs text-muted">None.</li>}
        </ul>
      </div>

      {error !== undefined && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          disabled={!ready}
          loading={save.isPending}
          onClick={() => {
            save.mutate();
          }}
        >
          {review ? 'Approve and use my keys' : 'Use these keys'}
        </Button>
        {data.keysReady && <Button onClick={onDone}>Cancel</Button>}
      </div>
    </section>
  );
}

/** /tv/shared/<id>: a shared canvas in TV mode (FR-18.1). */
export function ViewerTvView({ id }: { id: string }) {
  const view = useViewerCanvas(id);
  const data = view.data;
  const source = useViewerSource(id, data?.minRefreshSeconds ?? 60);
  if (view.isPending)
    return (
      <div className="p-6">
        <Skeleton className="h-64" />
      </div>
    );
  if (view.isError || data === undefined)
    return (
      <div className="p-6">
        <InTheWay
          mark="–"
          title="You don’t have access"
          text="The owner stopped sharing it with you, or you left it. Your keys are still in Keys."
          action={{ label: 'Shared with you', href: '/shared' }}
        />
      </div>
    );
  if (data.canvas === null || data.paused || (data.keys === 'viewer' && !data.keysReady))
    return (
      <div className="flex flex-col items-start gap-3 p-6">
        <p className="text-sm">
          This canvas needs you first: open it to add your keys or see why it’s paused.
        </p>
        <Link href={`/s/${id}`} className={buttonClasses('primary', 'sm')}>
          Open it
        </Link>
      </div>
    );
  return <SharedTv source={source} data={data.canvas} exitHref={`/s/${id}`} />;
}
