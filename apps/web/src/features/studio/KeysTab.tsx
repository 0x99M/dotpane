'use client';
// License keys (FR-15.5; OQ-116, screen 19): made in a batch for one or more of the seller's
// paid listings (a bundle), shown in full once with a CSV for the store, and listed afterwards
// by their first letters only. A key is revoked after a refund.
import { MARKET, type SellerKeySchema, type SellerListing } from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type * as z from 'zod';

import { Button } from '../../components/ui/Button.tsx';
import { Dialog, DialogBar, QUIET_ACTION } from '../../components/ui/Dialog.tsx';
import { PaneLead } from '../../components/ui/PaneThumb.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { cx } from '../../components/ui/cx.ts';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { formatDate } from '../../lib/format.ts';
import { downloadText, keysCsv } from '../market/parts.tsx';
import { studioKeys } from './keys.ts';
import { OwnPicture } from './ListingsTab.tsx';

type SellerKey = z.infer<typeof SellerKeySchema>;

const CARD = 'rounded-card bg-surface shadow-card';
const ACCOUNTS = [1, 2, 3, 5, 10] as const;
const EXPIRY = [
  { days: null, label: 'Never' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: 'A year' },
] as const;
type Days = (typeof EXPIRY)[number]['days'];

const plural = (n: number, one: string, many: string) =>
  n === 1 ? `1 ${one}` : `${String(n)} ${many}`;

/** "Runway", "Runway and Standup timer", "Runway, Standup timer and Habit streaks". */
function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;
}

/** What "Make keys" will make, in a sentence. */
export function keysSentence(
  count: number,
  names: readonly string[],
  accounts: number,
  days: Days,
): string {
  const stops =
    days === null
      ? 'never stops working'
      : `stops working ${days === 365 ? 'a year' : `${String(days)} days`} after you make it`;
  return `${plural(count, 'key', 'keys')} for ${listOf(names)}. Each works for ${plural(accounts, 'account', 'accounts')} and ${stops}.`;
}

function Choice({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cx(
        'min-h-10 min-w-11 rounded-pill px-3.5 text-sm font-bold',
        pressed ? 'bg-text text-on-dark' : 'bg-surface-muted hover:bg-border',
      )}
    >
      {children}
    </button>
  );
}

// --- the keys just made --------------------------------------------------------------------------

function NewKeysDialog({
  made,
  onClose,
}: {
  made: { keys: string[]; names: string[] } | undefined;
  onClose: () => void;
}) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const keys = made?.keys ?? [];
  const close = () => {
    setSaved(false);
    setCopied(false);
    onClose();
  };
  return (
    <Dialog
      open={made !== undefined}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={`${plural(keys.length, 'key', 'keys')} for ${listOf(made?.names ?? [])}`}
      // The pane the keys open, and when (OQ-129).
      lead={<PaneLead name={made?.names[0] ?? ''} />}
      titleNote="Made just now"
    >
      {/* The one thing not to miss: said in the warning colour. */}
      <p className="rounded-control bg-warning-soft px-3.5 py-3 text-[13px] font-semibold text-warning">
        This is the only time you’ll see them in full. Download them and load them into your store.
      </p>
      <ul
        aria-label="New keys"
        className="max-h-60 overflow-y-auto rounded-row bg-surface-muted p-3 font-mono text-[13px]"
      >
        {keys.map((k) => (
          <li key={k}>{k}</li>
        ))}
      </ul>
      <p aria-live="polite" className="text-xs text-muted">
        {saved
          ? 'Saved. Dotpane keeps only the first letters of each key.'
          : 'Dotpane keeps only the first letters of each key: it can’t show them again.'}
      </p>
      <DialogBar>
        <button type="button" className={QUIET_ACTION} onClick={close}>
          {saved ? 'Done' : 'Close without saving'}
        </button>
        <span className="flex-1" />
        <Button
          onClick={() => {
            void navigator.clipboard.writeText(keys.join('\n')).then(
              () => {
                setSaved(true);
                setCopied(true);
              },
              () => {
                setCopied(false);
              },
            );
          }}
        >
          {copied ? 'Copied' : 'Copy all'}
        </Button>
        <Button
          variant="primary"
          className="ml-1"
          onClick={() => {
            downloadText(
              `dotpane-keys-${new Date().toISOString().slice(0, 10)}.csv`,
              keysCsv(keys),
            );
            setSaved(true);
          }}
        >
          Download .csv
        </Button>
      </DialogBar>
    </Dialog>
  );
}

// --- making keys ---------------------------------------------------------------------------------

function MakeKeys({ listings, preselect }: { listings: SellerListing[]; preselect?: string }) {
  const client = useQueryClient();
  const paid = listings.filter((l) => l.access === 'key');
  const [chosen, setChosen] = useState<string[]>(() =>
    preselect !== undefined && paid.some((l) => l.id === preselect) ? [preselect] : [],
  );
  const [count, setCount] = useState('100');
  const [accounts, setAccounts] = useState<number>(1);
  const [days, setDays] = useState<Days>(null);
  const [made, setMade] = useState<{ keys: string[]; names: string[] }>();
  const names = paid.filter((l) => chosen.includes(l.id)).map((l) => l.name);
  const make = useMutation({
    mutationFn: () =>
      api.call(endpoints.createKeys, {
        body: {
          listingIds: chosen,
          count: Number(count),
          maxAccounts: accounts,
          expiresInDays: days,
        },
      }),
    onSuccess: (result) => {
      setMade({ keys: result.keys, names });
      void client.invalidateQueries({ queryKey: studioKeys.keys });
    },
  });
  const n = Number(count);
  const countOk = Number.isInteger(n) && n >= 1 && n <= MARKET.maxKeysPerBatch;
  const ready = chosen.length > 0 && countOk;

  if (paid.length === 0)
    return (
      <section className={`${CARD} flex flex-col gap-2 p-5 md:p-6`}>
        <h2 className="text-base font-extrabold">Make keys for your store</h2>
        <p className="text-sm text-muted">
          Keys are for panes you sell with a key. List one as “Paid, with a key” in Listings first.
        </p>
      </section>
    );
  return (
    <section className={`${CARD} p-5 md:p-6`}>
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) make.mutate();
        }}
      >
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-extrabold">Make keys for your store</h2>
          <p className="text-sm text-muted">
            You sell the keys on your own store. A buyer redeems one here to get the pane.
          </p>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-bold">Which panes</legend>
          <p className="text-xs text-muted">
            Pick several to sell a bundle: one key opens them all.
          </p>
          <div className="flex flex-wrap gap-2.5">
            {paid.map((l) => {
              const on = chosen.includes(l.id);
              return (
                <label
                  key={l.id}
                  className={cx(
                    'flex w-36 cursor-pointer flex-col gap-2 rounded-row border-2 p-2 focus-within:ring-2 focus-within:ring-focus',
                    on ? 'border-text bg-surface' : 'border-border hover:border-border-strong',
                  )}
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={on}
                    onChange={(e) => {
                      setChosen((c) =>
                        e.target.checked ? [...c, l.id] : c.filter((x) => x !== l.id),
                      );
                    }}
                  />
                  <span className="relative">
                    <OwnPicture listing={l} className="h-20 w-full" />
                    {on && (
                      <span
                        aria-hidden="true"
                        className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-pill bg-text text-on-dark"
                      >
                        <Icon name="check" size={12} />
                      </span>
                    )}
                  </span>
                  <span className="truncate px-0.5 text-[13px] font-bold">{l.name}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <div className="grid gap-5 md:grid-cols-[10rem_auto_auto] md:items-start">
          <Input
            label="How many keys"
            type="number"
            min={1}
            max={MARKET.maxKeysPerBatch}
            value={count}
            {...(countOk ? {} : { error: `From 1 to ${String(MARKET.maxKeysPerBatch)}.` })}
            onChange={(e) => {
              setCount(e.target.value);
            }}
          />
          <div
            role="group"
            aria-label="Accounts each key works for"
            className="flex flex-col gap-2"
          >
            <span className="text-sm font-bold">Accounts each key works for</span>
            <div className="flex flex-wrap gap-1.5">
              {ACCOUNTS.map((a) => (
                <Choice
                  key={a}
                  pressed={accounts === a}
                  onClick={() => {
                    setAccounts(a);
                  }}
                >
                  {a}
                </Choice>
              ))}
            </div>
          </div>
          <div role="group" aria-label="Keys stop working" className="flex flex-col gap-2">
            <span className="text-sm font-bold">
              Keys stop working{' '}
              <span className="font-normal text-muted">· for subscriptions and trials</span>
            </span>
            <div className="flex flex-wrap gap-1.5">
              {EXPIRY.map((e) => (
                <Choice
                  key={e.label}
                  pressed={days === e.days}
                  onClick={() => {
                    setDays(e.days);
                  }}
                >
                  {e.label}
                </Choice>
              ))}
            </div>
          </div>
        </div>
        {make.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(make.error)}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="submit" variant="primary" disabled={!ready} loading={make.isPending}>
            {countOk ? `Make ${plural(n, 'key', 'keys')}` : 'Make keys'}
          </Button>
          <p aria-live="polite" className="min-w-0 flex-1 text-sm text-muted">
            {ready
              ? keysSentence(n, names, accounts, days)
              : chosen.length === 0
                ? 'Pick the pane the keys are for.'
                : ''}
          </p>
        </div>
      </form>
      <NewKeysDialog
        made={made}
        onClose={() => {
          setMade(undefined);
          make.reset();
          setChosen([]);
        }}
      />
    </section>
  );
}

// --- the keys made before ------------------------------------------------------------------------

type Filter = 'all' | 'unused' | 'used' | 'revoked';
const FILTERS: readonly (readonly [Filter, string])[] = [
  ['all', 'All'],
  ['unused', 'Not used'],
  ['used', 'Used'],
  ['revoked', 'Revoked'],
];

/** Which of the filters a key is under: every key is under exactly one besides All. */
export function keyGroup(k: Pick<SellerKey, 'revokedAt' | 'redemptions'>): Exclude<Filter, 'all'> {
  if (k.revokedAt !== null) return 'revoked';
  return k.redemptions > 0 ? 'used' : 'unused';
}

function keyState(
  k: Pick<SellerKey, 'revokedAt' | 'expiresAt'>,
  now: number,
): { label: string; tone: string } {
  if (k.revokedAt !== null) return { label: 'Revoked', tone: 'bg-danger-soft text-danger' };
  if (k.expiresAt !== null && Date.parse(k.expiresAt) <= now)
    return { label: 'Expired', tone: 'bg-surface-muted text-muted' };
  return { label: 'Active', tone: 'bg-success-soft text-success' };
}

export function KeysTab({
  listings,
  preselect,
}: {
  listings: SellerListing[];
  /** The listing "Make keys" was pressed on. */
  preselect?: string | undefined;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const keys = useQuery({
    queryKey: studioKeys.keys,
    queryFn: () => api.call(endpoints.studioKeys),
  });
  const [revoking, setRevoking] = useState<SellerKey>();
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const revoke = useMutation({
    mutationFn: (id: string) => api.call(endpoints.revokeKey, { params: { id } }),
    onSuccess: () => {
      setRevoking(undefined);
      void client.invalidateQueries({ queryKey: studioKeys.keys });
      toast({ title: 'Key revoked' });
    },
  });
  const names = new Map(listings.map((l) => [l.id, l.name]));
  const opens = (k: SellerKey) => k.listingIds.map((id) => names.get(id) ?? 'A removed pane');
  // When the tab opened: whether a key has expired doesn't need to tick.
  const [now] = useState(() => Date.now());

  let list;
  if (keys.isPending) list = <Skeleton className="h-32" />;
  else if (keys.isError)
    list = (
      <ErrorState
        message={errorMessage(keys.error)}
        onRetry={() => {
          void keys.refetch();
        }}
      />
    );
  else if (keys.data.length === 0)
    list = <p className="text-sm text-muted">No keys yet. The ones you make are listed here.</p>;
  else {
    const all = keys.data;
    const counts = { all: all.length, unused: 0, used: 0, revoked: 0 };
    for (const k of all) counts[keyGroup(k)] += 1;
    const q = search.trim().toLowerCase();
    const shown = all.filter(
      (k) =>
        (filter === 'all' || keyGroup(k) === filter) &&
        (q === '' ||
          k.prefix.toLowerCase().includes(q) ||
          opens(k).some((n) => n.toLowerCase().includes(q))),
    );
    list = (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
            {FILTERS.map(([value, label]) => (
              <Choice
                key={value}
                pressed={filter === value}
                onClick={() => {
                  setFilter(value);
                }}
              >
                {label} · {counts[value]}
              </Choice>
            ))}
          </div>
          <Input
            label="Search your keys"
            hideLabel
            type="search"
            placeholder="A key’s first letters, or a pane"
            className="min-w-48 flex-1 md:max-w-72 md:ml-auto"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
            }}
          />
        </div>
        {shown.length === 0 ? (
          <p role="status" className="text-sm text-muted">
            No key matches.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] text-left text-sm">
              <thead className="border-b border-border text-xs text-muted">
                <tr>
                  {['Key', 'Opens', 'Used', 'Stops working', 'State'].map((h) => (
                    <th key={h} scope="col" className="px-3 py-2.5 font-semibold">
                      {h}
                    </th>
                  ))}
                  <th scope="col" className="px-3 py-2.5 font-semibold">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((k) => {
                  const state = keyState(k, now);
                  return (
                    <tr key={k.id} className="border-b border-border last:border-0">
                      <th scope="row" className="px-3 py-2.5 font-mono text-[13px] font-normal">
                        {k.prefix}-…
                      </th>
                      <td className="px-3 py-2.5">{opens(k).join(', ')}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {k.redemptions} of {k.maxAccounts}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-muted">
                        {k.expiresAt === null ? 'Never' : formatDate(k.expiresAt)}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={cx(
                            'inline-flex rounded-pill px-2.5 py-0.5 text-xs font-bold',
                            state.tone,
                          )}
                        >
                          {state.label}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {k.revokedAt === null && (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Revoke ${k.prefix}`}
                            onClick={() => {
                              revoke.reset();
                              setRevoking(k);
                            }}
                          >
                            Revoke
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-muted">
          A key is shown in full once, when you make it. After that Dotpane keeps only its first
          letters, so nobody can read your keys here.
        </p>
      </>
    );
  }

  const used = revoking?.redemptions ?? 0;
  const panes = revoking === undefined ? '' : listOf(opens(revoking));
  return (
    <div className="flex flex-col gap-4">
      <MakeKeys
        key={preselect ?? 'none'}
        listings={listings}
        {...(preselect === undefined ? {} : { preselect })}
      />
      <section aria-label="Your keys" className={`${CARD} flex flex-col gap-4 p-5 md:p-6`}>
        <h2 className="text-base font-extrabold">Your keys</h2>
        {list}
      </section>
      <Dialog
        open={revoking !== undefined}
        onOpenChange={(open) => {
          if (!open) setRevoking(undefined);
        }}
        title={`Revoke ${revoking?.prefix ?? 'this key'}-…?`}
        description="Use this after a refund."
        ruled
        footer={
          <>
            <Button
              onClick={() => {
                setRevoking(undefined);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={revoke.isPending}
              onClick={() => {
                if (revoking !== undefined) revoke.mutate(revoking.id);
              }}
            >
              Revoke key
            </Button>
          </>
        }
      >
        <p className="text-sm">
          It can’t be redeemed any more.{' '}
          {used === 0
            ? 'Nobody has used it.'
            : `${plural(used, 'account', 'accounts')} used it: their ${panes} ${
                (revoking?.listingIds.length ?? 1) > 1 || used > 1
                  ? 'panes stay, and stop'
                  : 'pane stays, and stops'
              } getting updates.`}
        </p>
        {revoke.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(revoke.error)}
          </p>
        )}
      </Dialog>
    </div>
  );
}
