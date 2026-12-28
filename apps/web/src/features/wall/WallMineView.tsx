'use client';
// Your public pane (FR-21.1 to FR-21.4): the one pane an account has on the public canvas. It is
// one of your own panes, written in the pane editor; this page picks it and adds what is shown
// beside it (who it is by, a line, one link, up to three categories), shows it at the size your
// plan gives, and sends it for review. Where it stands is said at the top.
import {
  PLANS,
  type Plan,
  WALL,
  WALL_CATEGORIES,
  WALL_CATEGORY_LABELS,
  WALL_SIZES,
  type WallCategory,
  type WallMine,
  wallPx,
} from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';

import { PageHeader } from '../../components/shell/PageHeader.tsx';
import { Badge } from '../../components/ui/Badge.tsx';
import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { Select } from '../../components/ui/Select.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { cx } from '../../components/ui/cx.ts';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { useElementWidth } from '../../lib/dom-hooks.ts';
import { WALL_STARTER } from './starter.ts';
import { createWallHostApi } from './wall-host.ts';
import { untilText } from './wall-picture.ts';
import { wallKeys, WallPane } from './WallPane.tsx';

type Entry = NonNullable<WallMine['entry']>;

const PLAN_LABEL: Record<Plan, string> = { free: 'Free', pro: 'Pro', max: 'Max', ultra: 'Ultra' };

const STATE: Record<
  Entry['state'],
  { badge: string; tone: 'neutral' | 'accent' | 'warning' | 'danger' }
> = {
  draft: { badge: 'Not sent', tone: 'neutral' },
  pending: { badge: 'Waiting for review', tone: 'warning' },
  public: { badge: 'Public', tone: 'accent' },
  rejected: { badge: 'Sent back', tone: 'danger' },
  removed: { badge: 'Taken down', tone: 'danger' },
};

const count = (n: number) => n.toLocaleString('en');

/** Where the pane stands, in a sentence, with what its owner can do next. */
function Standing({ entry }: { entry: Entry }) {
  let title: string;
  let text: string;
  if (entry.state === 'pending') {
    title = 'Waiting for review';
    text = entry.isPublic
      ? 'Your change is with Dotpane. Until it is approved, everyone still sees the version before it.'
      : 'Sent to Dotpane, usually reviewed within a day. Nobody else can see it yet.';
  } else if (entry.state === 'rejected') {
    title = 'Sent back';
    text = entry.isPublic
      ? 'Change it and send it again. Your earlier version stays public until then.'
      : 'Change it and send it again.';
  } else if (entry.state === 'removed') {
    title = 'Taken down by Dotpane';
    text = 'Nobody sees it now. Change it and send it again to bring it back.';
  } else if (entry.state === 'public') {
    title = entry.onWallToday ? 'In the first rows today' : 'On the wall';
    text = entry.onWallToday
      ? 'Today’s order put your pane in the first rows. You can save a picture of them with your pane in focus.'
      : 'On the wall for everyone, further down today. Each day’s order gives every pane the same chance at the top.';
  } else {
    title = 'Not sent yet';
    text = 'Nobody else sees it until you send it and Dotpane approves it.';
  }
  return (
    <section
      aria-label="Where your pane stands"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-pane bg-surface px-5 py-4 shadow-card"
    >
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-extrabold tracking-[-0.02em]">{title}</h2>
        <p className="mt-0.5 text-[13.5px] text-muted">{text}</p>
        {entry.note !== null && (entry.state === 'rejected' || entry.state === 'removed') && (
          <p className="mt-2 rounded-row bg-danger-soft px-3 py-2 text-[13.5px] font-semibold">
            Dotpane’s note: {entry.note}
          </p>
        )}
      </div>
      {entry.isPublic && (
        <dl
          aria-label="The last seven days"
          className="flex gap-5 text-center"
          title={`Today: shown ${count(entry.stats.today.shown)}, opened ${count(entry.stats.today.opened)}, ${count(entry.stats.today.clicks)} clicks`}
        >
          {(
            [
              ['Shown', entry.stats.week.shown],
              ['Opened', entry.stats.week.opened],
              ['Clicks', entry.stats.week.clicks],
            ] as const
          ).map(([label, n]) => (
            <div key={label}>
              <dd className="text-lg font-extrabold tracking-[-0.02em] tabular-nums">{count(n)}</dd>
              <dt className="text-xs font-semibold text-muted">{label} · 7 days</dt>
            </div>
          ))}
        </dl>
      )}
      {entry.isPublic && (
        <Link href={`/wall?pane=${entry.id}`} className={buttonClasses('secondary', 'sm')}>
          <Icon name="external" size={18} />
          See it on the wall
        </Link>
      )}
    </section>
  );
}

function SizeLadder({ plan }: { plan: Plan }) {
  const mine = PLANS.indexOf(plan);
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between text-[13px]">
        <span className="font-bold">Size</span>
        <span className="text-muted">set by your plan</span>
      </div>
      <ul className="grid grid-cols-4 gap-2" aria-label="Sizes by plan">
        {PLANS.map((p, i) => {
          const { w, h } = WALL_SIZES[p];
          const on = p === plan;
          return (
            <li
              key={p}
              aria-current={on ? 'true' : undefined}
              className={cx(
                'flex flex-col items-center gap-1.5 rounded-row px-1 pt-3 pb-2.5 text-center',
                on ? 'ring-2 ring-text' : 'ring-1 ring-border',
              )}
            >
              <span className="grid h-10 place-items-center">
                <span
                  className={cx('rounded-[4px]', on ? 'bg-text' : 'bg-border')}
                  style={{ width: w * 9, height: h * 9 }}
                />
              </span>
              <span className="text-[13px] font-bold">
                {PLAN_LABEL[p]} · {w} × {h}
              </span>
              <span className={cx('text-[11.5px] font-semibold', !on && 'text-muted')}>
                {on ? 'Your plan' : i > mine ? `On ${PLAN_LABEL[p]}` : 'Smaller'}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * FR-21.14: what is on the wall today, and the way to it, on the page the side menu's "Public
 * canvas" opens. Nothing is shown until the wall is known.
 */
function TodaysWall() {
  const wall = useQuery({
    queryKey: wallKeys.today,
    queryFn: () => api.call(endpoints.wallToday),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const [now] = useState(() => new Date());
  if (wall.data === undefined) return null;
  const total = wall.data.total;
  return (
    <section
      aria-label="Today’s wall"
      className="flex flex-wrap items-center justify-between gap-3 rounded-pane bg-surface p-5 shadow-card md:px-6"
    >
      <div className="min-w-0 text-[13px]">
        <h2 className="font-bold">Today’s wall</h2>
        <p className="text-muted">
          {total === 0
            ? 'Nothing is on the wall yet.'
            : `${total === 1 ? '1 pane' : `${String(total)} panes`} on the wall · a new order in ${untilText(new Date(wall.data.nextDrawAt), now)}`}
        </p>
      </div>
      <Link href="/wall" className={buttonClasses('secondary', 'sm')}>
        See today’s wall →
      </Link>
    </section>
  );
}

export function WallMineView() {
  const mine = useQuery({ queryKey: wallKeys.mine, queryFn: () => api.call(endpoints.wallMine) });
  if (mine.isPending)
    return (
      <>
        <PageHeader title="Your public pane" />
        <div className="p-4 md:p-6">
          <Skeleton className="h-96" />
        </div>
      </>
    );
  if (mine.isError)
    return (
      <>
        <PageHeader title="Your public pane" />
        <div className="p-4 md:p-6">
          <ErrorState message={errorMessage(mine.error)} onRetry={() => void mine.refetch()} />
        </div>
      </>
    );
  // The form starts from what is saved: a new one for each entry, so its fields are its own.
  return <Editor key={mine.data.entry?.id ?? 'new'} mine={mine.data} />;
}

function Editor({ mine }: { mine: WallMine }) {
  const client = useQueryClient();
  const toast = useToast();
  const hostApi = useMemo(() => createWallHostApi(), []);
  const entry = mine.entry;
  const [paneId, setPaneId] = useState(entry?.paneId ?? '');
  const [name, setName] = useState(entry?.details.name ?? '');
  const [by, setBy] = useState(entry?.details.by ?? '');
  const [tagline, setTagline] = useState(entry?.details.tagline ?? '');
  const [link, setLink] = useState(entry?.details.link ?? '');
  const [categories, setCategories] = useState<readonly WallCategory[]>(
    entry?.details.categories ?? [],
  );
  const [removing, setRemoving] = useState(false);

  const panes = useQuery({ queryKey: ['panes'], queryFn: () => api.call(endpoints.listPanes) });
  // Only what the user wrote: Gallery and Marketplace copies are someone else's code.
  const own = (panes.data ?? []).filter((p) => p.gallerySlug === null && p.listing === null);
  const chosen = own.find((p) => p.id === paneId);
  const version = useQuery({
    queryKey: ['panes', paneId, 'versions', chosen?.latestVersionNumber],
    queryFn: () =>
      api.call(endpoints.getVersion, {
        params: { id: paneId, number: String(chosen?.latestVersionNumber ?? 1) },
      }),
    enabled: chosen?.latestVersionNumber != null,
  });
  // Only the three files go to the frame: it refuses anything else (SEC-09).
  const saved = version.data;
  const code = useMemo(
    () => (saved === undefined ? undefined : { html: saved.html, css: saved.css, js: saved.js }),
    [saved],
  );
  const callsOut =
    version.data !== undefined &&
    (version.data.manifest.network.length > 0 ||
      Object.keys(version.data.manifest.secrets).length > 0);

  const done = (next: WallMine) => {
    client.setQueryData(wallKeys.mine, next);
  };
  const details = () => ({
    paneId,
    name: name.trim(),
    by: by.trim(),
    tagline: tagline.trim(),
    link: link.trim(),
    categories: [...categories],
  });
  const save = useMutation({
    mutationFn: () => api.call(endpoints.saveWallMine, { body: details() }),
    onSuccess: (next) => {
      done(next);
      toast({ title: 'Saved.' });
    },
  });
  const send = useMutation({
    mutationFn: async () => {
      await api.call(endpoints.saveWallMine, { body: details() });
      return await api.call(endpoints.sendWallMine);
    },
    onSuccess: (next) => {
      done(next);
      toast({ title: 'Sent for review.', description: 'Dotpane usually answers within a day.' });
    },
  });
  const withdraw = useMutation({
    mutationFn: () => api.call(endpoints.withdrawWallMine),
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: () => api.call(endpoints.deleteWallMine),
    onSuccess: () => {
      setRemoving(false);
      void client.invalidateQueries({ queryKey: wallKeys.mine });
      toast({ title: 'Your public pane is removed.' });
    },
  });
  const start = useMutation({
    mutationFn: async () => {
      const title = name.trim() === '' ? 'My public pane' : name.trim();
      const pane = await api.call(endpoints.createPane, {
        body: { name: title, template: 'blank' },
      });
      await api.call(endpoints.saveDraft, {
        params: { id: pane.id },
        body: {
          html: WALL_STARTER.html,
          css: WALL_STARTER.css,
          js: WALL_STARTER.js,
          manifest: WALL_STARTER.manifest(title),
        },
      });
      await api.call(endpoints.saveVersion, { params: { id: pane.id } });
      return pane;
    },
    onSuccess: async (pane) => {
      await client.invalidateQueries({ queryKey: ['panes'] });
      setPaneId(pane.id);
      if (name.trim() === '') setName(pane.name);
    },
  });

  const error = [save, send, withdraw, remove, start].find((m) => m.isError)?.error;
  const busy = save.isPending || send.isPending || withdraw.isPending || start.isPending;
  const complete =
    chosen?.latestVersionNumber != null &&
    !callsOut &&
    name.trim() !== '' &&
    by.trim() !== '' &&
    link.trim() !== '' &&
    categories.length > 0;

  const room = useRef<HTMLDivElement>(null);
  const width = useElementWidth(room);
  const size = mine.size;
  const scale = width === 0 ? 1 : Math.min(1, (width - 48) / wallPx(size.w));

  const toggle = (c: WallCategory) => {
    setCategories((current) =>
      current.includes(c)
        ? current.filter((x) => x !== c)
        : current.length >= WALL.maxCategories
          ? current
          : [...current, c],
    );
  };

  return (
    <>
      <PageHeader
        title="Your public pane"
        actions={
          <>
            {entry !== null && (
              <Badge tone={STATE[entry.state].tone}>{STATE[entry.state].badge}</Badge>
            )}
            <Link href="/wall" className={buttonClasses('secondary', 'sm')}>
              <Icon name="globe" size={18} />
              See the public canvas
            </Link>
          </>
        }
      />
      <div className="flex flex-col gap-5 p-4 md:p-6">
        {entry !== null && <Standing entry={entry} />}
        <div className="grid gap-5 lg:grid-cols-[minmax(0,460px)_minmax(0,1fr)]">
          <form
            className="flex flex-col gap-5 rounded-pane bg-surface p-5 shadow-card md:p-6"
            onSubmit={(event) => {
              event.preventDefault();
              if (complete) send.mutate();
            }}
          >
            <div className="flex flex-col gap-2">
              <Select
                label="The pane to show"
                hint="One of the panes you wrote. It can’t call out: no hosts and no keys in its manifest."
                value={paneId}
                onValueChange={(value) => {
                  setPaneId(value);
                  const picked = own.find((p) => p.id === value);
                  if (picked !== undefined && name.trim() === '') setName(picked.name);
                }}
                options={[
                  {
                    value: '',
                    label: own.length === 0 ? 'You have no pane of your own yet' : 'Choose a pane',
                  },
                  ...own.map((p) => ({
                    value: p.id,
                    label: p.latestVersionNumber === null ? `${p.name} (no saved version)` : p.name,
                  })),
                ]}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    start.mutate();
                  }}
                >
                  <Icon name="plus" size={18} />
                  Start a new pane
                </Button>
                {chosen !== undefined && (
                  <Link href={`/panes/${chosen.id}`} className={buttonClasses('secondary', 'sm')}>
                    <Icon name="pencil" size={18} />
                    Edit its code
                  </Link>
                )}
              </div>
              {chosen?.latestVersionNumber === null && (
                <p className="text-[13px] font-semibold text-danger">
                  Save a version of this pane in the editor first.
                </p>
              )}
              {callsOut && (
                <p className="text-[13px] font-semibold text-danger">
                  This pane names a host or a key in its manifest. A public pane can’t call out:
                  remove them and save a version.
                </p>
              )}
            </div>
            <SizeLadder plan={mine.plan} />
            <Input
              label="Name"
              value={name}
              maxLength={80}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
            <Input
              label="By"
              hint="Your name or your company’s, as shown under the pane’s name."
              value={by}
              maxLength={WALL.maxByLength}
              onChange={(event) => {
                setBy(event.target.value);
              }}
            />
            <fieldset>
              <legend className="mb-2 flex w-full items-baseline justify-between text-[13px]">
                <span className="font-bold">Categories</span>
                <span className="text-muted">
                  {categories.length} of {WALL.maxCategories} chosen
                </span>
              </legend>
              <div className="flex flex-wrap gap-1.5">
                {WALL_CATEGORIES.map((c) => {
                  const on = categories.includes(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={on}
                      disabled={!on && categories.length >= WALL.maxCategories}
                      onClick={() => {
                        toggle(c);
                      }}
                      className={cx(
                        'flex min-h-9 items-center gap-1 rounded-pill px-3 text-[12.5px] font-bold disabled:opacity-45',
                        on ? 'bg-text text-on-dark' : 'ring-1 ring-border hover:bg-surface-muted',
                      )}
                    >
                      {on && <Icon name="check" size={14} strokeWidth={2.4} />}
                      {WALL_CATEGORY_LABELS[c]}
                    </button>
                  );
                })}
              </div>
            </fieldset>
            <Input
              label="Where a click goes"
              hint="One https address. It is the only way from your pane to your site."
              type="url"
              inputMode="url"
              placeholder="https://"
              value={link}
              maxLength={WALL.maxLinkLength}
              onChange={(event) => {
                setLink(event.target.value);
              }}
            />
            <Input
              label="One line about it"
              hint="Shown when someone opens your pane."
              value={tagline}
              maxLength={WALL.maxTaglineLength}
              onChange={(event) => {
                setTagline(event.target.value);
              }}
            />
            {error !== undefined && (
              <p role="alert" className="text-[13px] font-semibold text-danger">
                {errorMessage(error)}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {entry?.state === 'pending' ? (
                <Button
                  disabled={busy}
                  onClick={() => {
                    withdraw.mutate();
                  }}
                >
                  Take it back
                </Button>
              ) : (
                <Button type="submit" variant="primary" disabled={!complete || busy}>
                  {entry?.isPublic === true ? 'Send the change for review' : 'Send for review'}
                </Button>
              )}
              <Button
                disabled={paneId === '' || !complete || busy}
                onClick={() => {
                  save.mutate();
                }}
              >
                Save
              </Button>
              <span className="flex-1" />
              {entry !== null && (
                <Button
                  variant="ghost"
                  className="text-danger"
                  onClick={() => {
                    setRemoving(true);
                  }}
                >
                  Remove
                </Button>
              )}
            </div>
            <p className="text-[13px] text-muted">
              Dotpane looks at every pane before anyone else sees it, usually within a day. A pane
              may not mislead, sell anything illegal, or show adult or hateful content.
            </p>
            {/* FR-21.15 */}
            <p className="text-[13px] text-muted">
              Your pane is shown while you keep using Dotpane. After {WALL.inactiveDays} days away
              it waits until you sign in again.
            </p>
          </form>

          <div className="flex flex-col gap-5 self-start">
            <section
              aria-label="As it will look on the wall"
              className="flex flex-col gap-3 rounded-pane bg-surface p-5 shadow-card md:p-6"
            >
              <div className="flex items-baseline justify-between text-[13px]">
                <h2 className="font-bold">As it will look on the wall</h2>
                <span className="text-muted">
                  {size.w} × {size.h} cells · {wallPx(size.w)} × {wallPx(size.h)} px
                </span>
              </div>
              <div
                ref={room}
                className="dp-dots grid min-h-64 place-items-center rounded-control bg-bg p-6"
              >
                {code !== undefined && saved !== undefined && chosen !== undefined ? (
                  <WallPane
                    key={`${chosen.id}:${String(saved.number)}`}
                    pane={{
                      id: chosen.id,
                      name: name.trim() === '' ? chosen.name : name.trim(),
                      ...size,
                    }}
                    hostApi={hostApi}
                    scale={scale}
                    interactive
                    eager
                    code={code}
                  />
                ) : (
                  <p className="max-w-xs text-center text-sm text-muted">
                    {chosen === undefined
                      ? 'Choose a pane, or start a new one, to see it here.'
                      : 'This pane has no saved version to show yet.'}
                  </p>
                )}
              </div>
              <p className="text-[13px] text-muted">
                The pane is drawn at this exact size on every screen and scaled to fit. It runs with
                no network: it can’t call an API or load a picture from another site.
              </p>
            </section>
            <TodaysWall />
          </div>
        </div>
      </div>

      <Dialog
        open={removing}
        onOpenChange={setRemoving}
        title="Remove your public pane?"
        description="It leaves the public canvas for everyone. The pane itself stays in My panes."
        footer={
          <>
            <Button
              onClick={() => {
                setRemoving(false);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={remove.isPending}
              onClick={() => {
                remove.mutate();
              }}
            >
              Remove
            </Button>
          </>
        }
      >
        {null}
      </Dialog>
    </>
  );
}
