'use client';
// My panes (UI-BASIC §3.3; OQ-116, screen 10; `revamp/MyPanes.dc.html`): a list to search and
// filter, each pane with where it came from, the canvases it is on by name, when it was last
// edited, one action ("Add to a canvas", or the update a bought pane has waiting) and a "more"
// menu. "New pane" creates one from a starting point (FR-04.1) and opens the editor; on Free
// there is no New pane: panes come from the Gallery (FR-12.7). Import and export (FR-04.10, Max)
// are in the page's "more" menu.
import { hasMaxFeatures, type PanePlaces, type PaneSummarySchema } from '@dotpane/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { DropdownMenu as M } from 'radix-ui';
import { useState } from 'react';
import type * as z from 'zod';

import { PageHeader } from '../../components/shell/PageHeader.tsx';
import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { PaneThumb } from '../../components/ui/PaneThumb.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { dayAndTime } from '../../lib/format.ts';
import { useMe } from '../../lib/hooks.ts';
import { AddToCanvasDialog } from './AddToCanvasDialog.tsx';
import { DeletePaneDialog } from './DeletePaneDialog.tsx';
import { NewPaneDialog } from './NewPaneDialog.tsx';
import { RedeemDialog } from '../market/RedeemDialog.tsx';
import { ExportPanesDialog, ImportPanesDialog } from './PaneFiles.tsx';
import { PanesEmpty } from './PanesEmpty.tsx';
import { RenamePaneDialog } from './RenamePaneDialog.tsx';
import { type CopyToUpdate, UpdateCopyDialog } from './UpdateCopyDialog.tsx';

type Pane = z.infer<typeof PaneSummarySchema>;
type Named = Pick<Pane, 'id' | 'name' | 'gallerySlug'>;

const FILTERS = [
  ['all', 'All'],
  ['mine', 'Written by me'],
  ['gallery', 'From the Gallery'],
  ['bought', 'Bought'],
  ['loose', 'Not on a canvas'],
] as const;
type Filter = (typeof FILTERS)[number][0];

const SORTS = [
  ['edited', 'Last edited first'],
  ['oldest', 'Oldest first'],
  ['name', 'Name, A to Z'],
] as const;
type Sort = (typeof SORTS)[number][0];

const MENU =
  'z-30 min-w-52 rounded-card border border-border bg-surface p-2 text-text shadow-overlay';
const MENU_ITEM =
  'flex h-10 cursor-pointer items-center justify-between gap-3 rounded-row px-2.5 text-sm outline-none data-[highlighted]:bg-surface-muted';
const TAG = 'rounded-pill px-2 py-0.5 text-[11px] font-bold whitespace-nowrap';
const MAX_TAG = cx(TAG, 'bg-text text-on-dark');
const ROUND =
  'grid shrink-0 place-items-center rounded-pill hover:bg-surface-muted data-[state=open]:bg-text data-[state=open]:text-on-dark';

/** Where a pane came from: the user's own unless it is a Gallery or Marketplace copy. */
const origin = (pane: Pane): Exclude<Filter, 'all' | 'loose'> =>
  pane.listing !== null ? 'bought' : pane.gallerySlug !== null ? 'gallery' : 'mine';

const versionText = (pane: Pane) =>
  pane.latestVersionNumber === null
    ? 'no version yet'
    : `version ${String(pane.latestVersionNumber)}`;

/** The second line: what the pane does when it came from elsewhere, its version when written here. */
function about(pane: Pane, places: PanePlaces | undefined): string {
  const from = origin(pane);
  if (from === 'mine') return `Written by you · ${versionText(pane)}`;
  const summary = places?.summary ?? '';
  if (from === 'gallery')
    return summary === '' ? `From the Gallery · ${versionText(pane)}` : summary;
  // A bought pane always says who it is from: the list is the one place that does.
  const seller = pane.listing?.sellerHandle ?? null;
  const by = seller === null ? 'From the Marketplace' : `From ${seller}`;
  return summary === '' ? by : `${by} · ${summary}`;
}

/**
 * The canvases a pane is on, by name. Until the names are here (or if they can't be had), the
 * count the list already has.
 */
function where(pane: Pane, places: PanePlaces | undefined): { text: string; names: string[] } {
  const names = places?.canvases.map((c) => c.name) ?? [];
  const count = places === undefined ? pane.usedOnCanvases : names.length;
  if (count === 0) return { text: 'Not on a canvas', names };
  if (count === 1 && names[0] !== undefined) return { text: `On ${names[0]}`, names };
  return { text: `On ${String(count)} ${count === 1 ? 'canvas' : 'canvases'}`, names };
}

function update(pane: Pane): CopyToUpdate | undefined {
  const { listing } = pane;
  const latest = listing?.latestVersion ?? null;
  if (listing === null || latest === null) return undefined;
  return {
    paneId: pane.id,
    name: pane.name,
    version: listing.version,
    latestVersion: latest,
    seller: listing.sellerHandle,
  };
}

function OriginTag({ pane }: { pane: Pane }) {
  const from = origin(pane);
  if (from === 'mine') return null;
  return (
    <span className={cx(TAG, from === 'gallery' ? 'bg-accent-soft' : 'bg-market-soft')}>
      {from === 'gallery' ? 'Gallery' : 'Marketplace'}
    </span>
  );
}

interface RowActions {
  onAdd: (pane: Named) => void;
  onUpdate: (copy: CopyToUpdate) => void;
  onRename: (pane: Named) => void;
  onExport: (pane: Named) => void;
  onDelete: (pane: Named) => void;
}

function Row({
  pane,
  places,
  onMax,
  ...on
}: { pane: Pane; places: PanePlaces | undefined; onMax: boolean } & RowActions) {
  const spot = where(pane, places);
  const copy = update(pane);
  const loose = spot.text === 'Not on a canvas';
  const edited = dayAndTime(pane.updatedAt);
  const saved = pane.latestVersionNumber !== null;
  return (
    <li className="flex min-h-[72px] items-center gap-3 rounded-row px-2.5 py-2 hover:bg-surface-muted/60 md:gap-3.5 md:px-3.5">
      <PaneThumb name={pane.name} slug={pane.gallerySlug} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <Link
            href={`/panes/${pane.id}`}
            className="min-w-0 truncate font-bold text-text hover:underline"
          >
            {pane.name}
          </Link>
          <OriginTag pane={pane} />
        </span>
        <span className="hidden truncate text-[13px] text-muted md:block">
          {about(pane, places)}
        </span>
        {/* A phone has room for two lines: where the pane is and when it changed. */}
        <span className="truncate text-[13px] text-muted md:hidden">
          <span className={cx(loose && 'font-semibold text-warning')}>{spot.text}</span> · {edited}
        </span>
      </div>
      <span
        className={cx(
          'hidden w-44 shrink-0 truncate text-[13px] md:block',
          loose ? 'font-semibold text-warning' : 'text-muted',
        )}
        title={spot.names.length > 1 ? spot.names.join(', ') : undefined}
      >
        {spot.text}
        {spot.names.length > 1 && <span className="sr-only">: {spot.names.join(', ')}</span>}
      </span>
      <span className="hidden w-32 shrink-0 text-[13px] text-muted lg:block">{edited}</span>
      {copy !== undefined ? (
        <Button
          size="sm"
          variant="primary"
          aria-label={`Update ${pane.name} to v${String(copy.latestVersion)}`}
          onClick={() => {
            on.onUpdate(copy);
          }}
        >
          <span className="md:hidden">Update</span>
          <span className="hidden md:inline">Update to v{copy.latestVersion}</span>
        </Button>
      ) : (
        // A phone has no room for it beside the name: there it is in the "more" menu. (A wrapper,
        // because a button's own `inline-flex` wins over `hidden`.)
        <span className="hidden shrink-0 md:block">
          {saved ? (
            <Button
              size="sm"
              aria-label={`Add ${pane.name} to a canvas`}
              onClick={() => {
                on.onAdd(pane);
              }}
            >
              Add to a canvas
            </Button>
          ) : (
            <Link
              href={`/panes/${pane.id}`}
              aria-label={`Finish ${pane.name} in the editor`}
              className={buttonClasses('secondary', 'sm')}
            >
              Finish in the editor
            </Link>
          )}
        </span>
      )}
      <M.Root>
        <M.Trigger asChild>
          <button
            type="button"
            aria-label={`More for ${pane.name}`}
            className={cx(ROUND, 'h-11 w-11 text-muted md:h-9 md:w-9')}
          >
            <Icon name="more" />
          </button>
        </M.Trigger>
        <M.Portal>
          <M.Content align="end" sideOffset={6} className={MENU}>
            <M.Item asChild>
              <Link href={`/panes/${pane.id}`} className={MENU_ITEM}>
                Open in the editor
              </Link>
            </M.Item>
            {saved && (
              <M.Item
                className={cx(MENU_ITEM, copy === undefined && 'md:hidden')}
                onSelect={() => {
                  on.onAdd(pane);
                }}
              >
                Add to a canvas
              </M.Item>
            )}
            <M.Item
              className={MENU_ITEM}
              onSelect={() => {
                on.onRename(pane);
              }}
            >
              Rename
            </M.Item>
            {/* LR-54: a Marketplace copy is never exported. */}
            {pane.listing === null &&
              (onMax ? (
                <M.Item
                  className={MENU_ITEM}
                  onSelect={() => {
                    on.onExport(pane);
                  }}
                >
                  Export
                </M.Item>
              ) : (
                <M.Item asChild>
                  <Link href="/account/plan" className={MENU_ITEM}>
                    Export
                    <span className={MAX_TAG}>Max</span>
                  </Link>
                </M.Item>
              ))}
            <M.Separator className="mx-1 my-1.5 h-px bg-border" />
            <M.Item
              className={cx(MENU_ITEM, 'text-danger')}
              onSelect={() => {
                on.onDelete(pane);
              }}
            >
              Delete…
            </M.Item>
          </M.Content>
        </M.Portal>
      </M.Root>
    </li>
  );
}

export function PanesView() {
  const panes = useQuery({ queryKey: ['panes'], queryFn: () => api.call(endpoints.listPanes) });
  // The canvases by name, and a line on each pane from elsewhere. The list doesn't wait for it.
  const placed = useQuery({
    queryKey: ['pane-places'],
    queryFn: () => api.call(endpoints.panePlaces),
    retry: false,
  });
  const me = useMe();
  const plan = me.data?.plan;
  const onMax = plan !== undefined && hasMaxFeatures(plan);
  const [text, setText] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('edited');
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [redeeming, setRedeeming] = useState(false);
  const [exporting, setExporting] = useState<readonly string[]>();
  const [adding, setAdding] = useState<Named>();
  const [renaming, setRenaming] = useState<Named>();
  const [deleting, setDeleting] = useState<Named>();
  const [updating, setUpdating] = useState<CopyToUpdate>();

  const all = panes.data ?? [];
  const places = new Map((placed.data?.panes ?? []).map((p) => [p.paneId, p]));
  const placesOf = (pane: Pane) => (placed.isSuccess ? places.get(pane.id) : undefined);
  const isLoose = (pane: Pane) => where(pane, placesOf(pane)).text === 'Not on a canvas';
  const words = text.trim().toLowerCase();
  const shown = all
    .filter((pane) => {
      if (filter === 'loose') return isLoose(pane);
      return filter === 'all' || origin(pane) === filter;
    })
    .filter(
      (pane) =>
        words === '' ||
        pane.name.toLowerCase().includes(words) ||
        about(pane, placesOf(pane)).toLowerCase().includes(words),
    )
    .sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      const order = a.updatedAt.localeCompare(b.updatedAt);
      return sort === 'oldest' ? order : -order;
    });

  // OQ-136: every plan writes panes, Free included (within its six).
  const newPane = (
    <Button
      variant="primary"
      onClick={() => {
        setCreating(true);
      }}
    >
      <Icon name="plus" />
      <span className="ml-1.5">New pane</span>
    </Button>
  );
  const pageMenu =
    plan === undefined ? null : (
      <M.Root>
        <M.Trigger asChild>
          <button
            type="button"
            aria-label="More: import and export"
            className={cx(ROUND, 'h-10 w-10 bg-surface text-text shadow-card')}
          >
            <Icon name="more" />
          </button>
        </M.Trigger>
        <M.Portal>
          <M.Content align="end" sideOffset={6} className={MENU}>
            {onMax ? (
              <>
                <M.Item
                  className={MENU_ITEM}
                  onSelect={() => {
                    setImporting(true);
                  }}
                >
                  Import panes…
                </M.Item>
                <M.Item
                  className={MENU_ITEM}
                  disabled={all.length === 0}
                  onSelect={() => {
                    setExporting([]);
                  }}
                >
                  Export panes…
                </M.Item>
              </>
            ) : (
              <M.Item asChild>
                <Link href="/account/plan" className={MENU_ITEM}>
                  Import and export
                  <span className={MAX_TAG}>Max</span>
                </Link>
              </M.Item>
            )}
          </M.Content>
        </M.Portal>
      </M.Root>
    );

  let body;
  if (panes.isPending) body = <Skeleton className="h-40" />;
  else if (panes.isError)
    body = (
      <ErrorState
        message={errorMessage(panes.error)}
        onRetry={() => {
          void panes.refetch();
        }}
      />
    );
  else if (all.length === 0)
    body = (
      <PanesEmpty
        onNew={() => {
          setCreating(true);
        }}
        onRedeem={() => {
          setRedeeming(true);
        }}
        onImport={
          onMax
            ? () => {
                setImporting(true);
              }
            : undefined
        }
      />
    );
  else
    body = (
      <>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <label className="relative block shrink-0 lg:w-72">
            <span className="sr-only">Search my panes</span>
            <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted">
              <Icon name="search" />
            </span>
            <input
              type="search"
              value={text}
              placeholder="Search my panes"
              className="h-12 w-full rounded-pill bg-surface pr-4 pl-10 text-sm shadow-card outline-none placeholder:text-muted focus-visible:ring-2 focus-visible:ring-text md:h-11"
              onChange={(e) => {
                setText(e.target.value);
              }}
            />
          </label>
          <div
            role="group"
            aria-label="Show"
            className="-mx-4 flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0"
          >
            {FILTERS.map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                className={cx(
                  'h-10 shrink-0 rounded-pill px-3.5 text-[13px] font-bold whitespace-nowrap md:h-9',
                  filter === value ? 'bg-text text-on-dark' : 'bg-surface hover:bg-surface-muted',
                )}
                onClick={() => {
                  setFilter(value);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <M.Root>
            <M.Trigger asChild>
              <button
                type="button"
                aria-label={`Sort: ${SORTS.find(([value]) => value === sort)?.[1] ?? ''}`}
                className="flex h-10 shrink-0 items-center gap-1.5 self-start rounded-pill px-3 text-[13px] font-bold text-muted hover:bg-surface md:h-9 lg:self-auto"
              >
                {SORTS.find(([value]) => value === sort)?.[1]}
                <Icon name="chevronDown" />
              </button>
            </M.Trigger>
            <M.Portal>
              <M.Content align="end" sideOffset={6} className={MENU}>
                <M.RadioGroup
                  value={sort}
                  onValueChange={(value) => {
                    setSort(value as Sort);
                  }}
                >
                  {SORTS.map(([value, label]) => (
                    <M.RadioItem key={value} value={value} className={MENU_ITEM}>
                      {label}
                      <M.ItemIndicator>
                        <Icon name="check" />
                      </M.ItemIndicator>
                    </M.RadioItem>
                  ))}
                </M.RadioGroup>
              </M.Content>
            </M.Portal>
          </M.Root>
        </div>
        {shown.length === 0 ? (
          <div className="flex flex-col items-start gap-3 rounded-card bg-surface p-6 shadow-card">
            <p role="status" className="text-sm text-muted">
              {words === ''
                ? 'No pane here. Try another filter.'
                : `No pane matches “${text.trim()}”.`}
            </p>
            <Button
              size="sm"
              onClick={() => {
                setText('');
                setFilter('all');
              }}
            >
              Show all panes
            </Button>
          </div>
        ) : (
          <ul aria-label="Panes" className="flex flex-col rounded-card bg-surface p-2 shadow-card">
            {shown.map((pane) => (
              <Row
                key={pane.id}
                pane={pane}
                places={placesOf(pane)}
                onMax={onMax}
                onAdd={setAdding}
                onUpdate={setUpdating}
                onRename={setRenaming}
                onExport={(p) => {
                  setExporting([p.id]);
                }}
                onDelete={setDeleting}
              />
            ))}
          </ul>
        )}
      </>
    );

  return (
    <>
      <PageHeader
        title="My panes"
        actions={
          <>
            {pageMenu}
            {newPane}
          </>
        }
      />
      <div className="flex flex-col gap-4 p-4 md:p-6">{body}</div>
      <NewPaneDialog open={creating} onOpenChange={setCreating} />
      <RedeemDialog open={redeeming} onOpenChange={setRedeeming} />
      <AddToCanvasDialog
        pane={adding}
        onOpenChange={(open) => {
          if (!open) setAdding(undefined);
        }}
      />
      <RenamePaneDialog
        pane={renaming}
        onOpenChange={(open) => {
          if (!open) setRenaming(undefined);
        }}
      />
      {deleting !== undefined && (
        <DeletePaneDialog
          pane={deleting}
          open
          onOpenChange={(open) => {
            if (!open) setDeleting(undefined);
          }}
          onDeleted={() => {
            setDeleting(undefined);
          }}
        />
      )}
      <UpdateCopyDialog
        copy={updating}
        onOpenChange={(open) => {
          if (!open) setUpdating(undefined);
        }}
      />
      {onMax && (
        <>
          <ExportPanesDialog
            open={exporting !== undefined}
            onOpenChange={(open) => {
              if (!open) setExporting(undefined);
            }}
            panes={all}
            initial={exporting ?? []}
          />
          <ImportPanesDialog open={importing} onOpenChange={setImporting} />
        </>
      )}
    </>
  );
}
