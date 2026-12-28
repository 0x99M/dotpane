'use client';
// The canvas page (UI-BASIC §3.2): header (rename, View/Edit, Add pane, settings), the dotted
// grid with panes, the settings panel, and the stacked view under 768px (FR-03.5). A board
// (FR-03.7) shows BoardView instead of the grid, and under 768px a choice of the board or the
// list (FR-03.11). Layout edits show at once and are saved by LayoutSaver; the canvas query
// cache is the server's truth.
import { CanvasBus, type FrameHost } from '@dotpane/frame-host';
import type {
  CanvasDetail,
  CanvasView as ViewSettings,
  Plan,
  Rect,
  Section,
} from '@dotpane/shared';
import { DEFAULT_CANVAS_VIEW, readingOrder } from '@dotpane/shared';
import { BOARD, CANVAS } from '@dotpane/shared/constants';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { EditableTitle } from '../../components/shell/EditableTitle.tsx';
import { PageHeader } from '../../components/shell/PageHeader.tsx';
import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { EmptyState } from '../../components/ui/EmptyState.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, endpoints, errorMessage, isApiError } from '../../lib/api/index.ts';
import { NARROW_QUERY, useElementWidth, useMediaQuery } from '../../lib/dom-hooks.ts';
import { useMe } from '../../lib/hooks.ts';
import { queryKeys } from '../../lib/query.ts';
import { ShareDialog } from '../share/ShareDialog.tsx';
import { ShareTip } from '../share/ShareTip.tsx';
import { AddPaneDialog } from './AddPaneDialog.tsx';
import { CanvasStart } from './CanvasStart.tsx';
import { BoardView, type CentreCell } from './board/BoardView.tsx';
import { CanvasGrid } from './CanvasGrid.tsx';
import { CanvasHeader } from './CanvasHeader.tsx';
import { type CanvasSettings, CanvasSettingsDialog } from './CanvasSettingsDialog.tsx';
import { geometryError, withRect } from './geometry.ts';
import {
  dotBackground,
  frameSize,
  type GridItem,
  gridDims,
  type PaneKey,
  placement,
  quickSizes,
  sameLayout,
  sizeBounds,
  toGridItems,
  toLayoutItems,
} from './grid.ts';
import { LayoutSaver, type SaverStatus } from './layout-saver.ts';
import { InstanceUpdateDialog, type PlacementToUpdate } from './InstanceUpdateDialog.tsx';
import { type Instance, PaneCard, type PaneExtended, runtimeKey } from './PaneCard.tsx';
import { PaneDialog, RemovePaneDialog } from './PaneDialog.tsx';
import { PaneKeysHint, PaneToolbar } from './PaneToolbar.tsx';

/** FR-03.4 / PRD wording for a layout conflict. */
export const CONFLICT_MESSAGE = 'Layout changed elsewhere — reload';

/** How long props edits wait before they're saved (they reach the frame at once). */
const PROPS_SAVE_DELAY_MS = 400;

export function CanvasView({ canvasId, safe = false }: { canvasId: string; safe?: boolean }) {
  const canvas = useQuery({
    queryKey: queryKeys.canvas(canvasId),
    queryFn: () => api.call(endpoints.getCanvas, { params: { id: canvasId } }),
  });
  const me = useMe();

  if (canvas.isError && isApiError(canvas.error, 'NOT_FOUND'))
    return (
      <>
        <PageHeader title="Canvas not found" />
        <div className="p-4 md:p-6">
          <EmptyState
            title="This canvas doesn't exist"
            description="It may have been deleted, or it belongs to someone else."
            action={
              <Link href="/" className={buttonClasses('primary')}>
                Go to your canvases
              </Link>
            }
          />
        </div>
      </>
    );
  if (canvas.isError || me.isError)
    return (
      <div className="p-4 md:p-6">
        <ErrorState
          message={errorMessage(canvas.error ?? me.error)}
          onRetry={() => {
            void canvas.refetch();
            void me.refetch();
          }}
        />
      </div>
    );
  if (canvas.data === undefined || me.data === undefined)
    return (
      <div
        className="flex flex-col gap-4 p-4 md:p-6"
        role="progressbar"
        aria-busy="true"
        aria-label="Loading canvas"
      >
        <Skeleton className="h-8 w-60" />
        <Skeleton className="h-80" />
      </div>
    );
  return (
    <CanvasBoard
      key={canvasId}
      canvas={canvas.data}
      minRefreshSeconds={me.data.limits.minRefreshSeconds}
      plan={me.data.plan}
      userName={me.data.user.name}
      safe={safe}
    />
  );
}

/** After a conflict: take the server's layout and start saving again. */
async function reloadLayout(
  client: ReturnType<typeof useQueryClient>,
  queryKey: readonly unknown[],
  saver: LayoutSaver,
  dropLocal: () => void,
): Promise<void> {
  await client.invalidateQueries({ queryKey });
  dropLocal();
  saver.resume();
}

const STATUS_TEXT: Partial<Record<SaverStatus, string>> = {
  pending: 'Unsaved changes',
  saving: 'Saving…',
  saved: 'Saved',
  error: 'Not saved',
};

function CanvasBoard({
  canvas,
  minRefreshSeconds,
  plan,
  userName,
  safe,
}: {
  canvas: CanvasDetail;
  minRefreshSeconds: number;
  plan: Plan;
  userName: string | null;
  /** LR-56: opened without running its panes. */
  safe: boolean;
}) {
  // Every running pane's frame, for the Share dialog's picture (FR-16.2).
  const [frames] = useState(() => new Map<string, FrameHost>());
  /** The Share dialog: the whole canvas ({}), one pane ({paneId}), or closed (null). */
  const [share, setShare] = useState<{ paneId?: string } | null>(null);
  const client = useQueryClient();
  const router = useRouter();
  const toast = useToast();
  const key = queryKeys.canvas(canvas.id);
  const narrow = useMediaQuery(NARROW_QUERY);
  const [mode, setMode] = useState<'view' | 'edit'>('view');
  const editing = mode === 'edit' && !narrow;
  const [selectedId, setSelectedId] = useState<string>();
  /** A dashboard in Edit (OQ-132): the pane whose tools are out, and the one being asked about. */
  const [chosenId, setChosenId] = useState<string>();
  const [removingId, setRemovingId] = useState<string>();
  /** Why the last key or quick size did nothing ("Overlaps another pane."). */
  const [notice, setNotice] = useState<string>();
  const [local, setLocal] = useState<GridItem[] | null>(null);
  const [localSections, setLocalSections] = useState<Section[] | null>(null);
  const isBoard = canvas.kind === 'board';
  /** A board under 768px: the list instead of the board (FR-03.11). */
  // A board on a phone opens as a list of its panes (OQ-116, screen 9), until the user asks for
  // the board itself.
  const [boardAsList, setBoardAsList] = useState(true);
  const boardList = boardAsList;
  const centreRef = useRef<CentreCell | null>(null);
  const sectionRef = useRef<(() => void) | null>(null);
  const [status, setStatus] = useState<SaverStatus>('idle');
  const [addOpen, setAddOpen] = useState(false);
  // Where "Add pane" starts when the empty canvas opened it: the Gallery, or the user's panes.
  const [addFrom, setAddFrom] = useState<'all' | 'mine'>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [panelError, setPanelError] = useState<string>();
  const [bus] = useState(() => new CanvasBus());
  const board = useRef<HTMLDivElement>(null);
  const width = useElementWidth(board);
  const propTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const saverRef = useRef<LayoutSaver | null>(null);

  // One saver per canvas, owned by this effect: created on mount, flushed and stopped on unmount
  // (leaving the page still sends what's pending).
  useEffect(() => {
    const canvasKey = queryKeys.canvas(canvas.id);
    const timers = propTimers.current;
    const dropLocal = () => {
      setLocal(null);
      setLocalSections(null);
    };
    const saver: LayoutSaver = new LayoutSaver({
      version: () => client.getQueryData<CanvasDetail>(canvasKey)?.layoutVersion ?? 0,
      save: async (items, layoutVersion, sections) =>
        (
          await api.call(endpoints.putLayout, {
            params: { id: canvas.id },
            body: { layoutVersion, items, ...(sections === undefined ? {} : { sections }) },
          })
        ).layoutVersion,
      onStatus: setStatus,
      onSaved: (layoutVersion, items, sections) => {
        const byId = new Map(items.map((i) => [i.instanceId, i]));
        client.setQueryData<CanvasDetail>(canvasKey, (old) =>
          old === undefined
            ? old
            : {
                ...old,
                layoutVersion,
                ...(sections === undefined ? {} : { sections }),
                instances: old.instances.map((inst) => {
                  const at = byId.get(inst.id);
                  return at === undefined ? inst : { ...inst, x: at.x, y: at.y, w: at.w, h: at.h };
                }),
              },
        );
        if (!saver.busy) dropLocal();
      },
      onConflict: () => {
        toast({
          title: CONFLICT_MESSAGE,
          tone: 'danger',
          action: {
            label: 'Reload',
            onClick: () => {
              void reloadLayout(client, canvasKey, saver, dropLocal);
            },
          },
        });
      },
      onError: (error) => {
        dropLocal();
        toast({
          title: "Couldn't save the layout",
          description: errorMessage(error),
          tone: 'danger',
        });
      },
    });
    saverRef.current = saver;
    return () => {
      saverRef.current = null;
      void saver.flush().finally(() => {
        saver.dispose();
      });
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, [canvas.id, client, toast]);

  /** Sends pending layout changes now (before adding, removing or resizing the canvas). */
  const flushLayout = async () => {
    await saverRef.current?.flush();
  };

  // Manifests (for size bounds), shared with the cards' runtime queries.
  const runtimes = useQueries({
    queries: canvas.instances.map((instance) => ({
      queryKey: runtimeKey(instance.id, instance.versionNumber),
      queryFn: () => api.call(endpoints.instanceRuntime, { params: { id: instance.id } }),
      enabled: instance.versionNumber !== null,
      staleTime: Infinity,
    })),
  });
  const manifests = new Map(
    canvas.instances.map((instance, i) => [instance.id, runtimes[i]?.data?.manifest]),
  );
  const boundsOf = (id: string) => {
    const manifest = manifests.get(id);
    return manifest === undefined ? undefined : sizeBounds(manifest);
  };

  // What's on screen: local edits over the server's positions.
  const localById = new Map((local ?? []).map((item) => [item.i, item]));
  const placed: Instance[] = canvas.instances.map((instance) => {
    const at = localById.get(instance.id);
    return at === undefined ? instance : { ...instance, x: at.x, y: at.y, w: at.w, h: at.h };
  });
  const items = toGridItems(placed, boundsOf);
  const dims = gridDims(Math.max(width, 1), canvas.columns, canvas.cellHeight);

  const sections = isBoard ? (localSections ?? canvas.sections) : [];

  const commit = (next: GridItem[], nextSections?: Section[]) => {
    if (nextSections === undefined && sameLayout(next, items)) return;
    setLocal(next);
    if (nextSections !== undefined) setLocalSections(nextSections);
    saverRef.current?.schedule(toLayoutItems(next), nextSections);
  };

  const invalidateLists = () =>
    client.invalidateQueries({ queryKey: queryKeys.canvases, exact: true });

  const rename = useMutation({
    mutationFn: (name: string) =>
      api.call(endpoints.updateCanvas, { params: { id: canvas.id }, body: { name } }),
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: key }), invalidateLists()]);
    },
    onError: (error) => {
      toast({
        title: "Couldn't rename the canvas",
        description: errorMessage(error),
        tone: 'danger',
      });
    },
  });

  const add = useMutation({
    mutationFn: async (paneId: string) => {
      await flushLayout();
      // On a board the pane goes near the middle of the screen (FR-03.7).
      const near = isBoard ? centreRef.current?.() : undefined;
      return api.call(endpoints.createInstance, {
        params: { id: canvas.id },
        body: { paneId, ...(near === undefined ? {} : { near }) },
      });
    },
    onSuccess: async () => {
      setAddOpen(false);
      await Promise.all([client.invalidateQueries({ queryKey: key }), invalidateLists()]);
    },
  });

  const remove = useMutation({
    mutationFn: async (instanceId: string) => {
      await flushLayout();
      await api.call(endpoints.deleteInstance, { params: { id: instanceId } });
    },
    onSuccess: async () => {
      setSelectedId(undefined);
      setChosenId(undefined);
      setLocal(null);
      setLocalSections(null);
      await Promise.all([client.invalidateQueries({ queryKey: key }), invalidateLists()]);
    },
    onError: (error) => {
      toast({
        title: "Couldn't remove the pane",
        description: errorMessage(error),
        tone: 'danger',
      });
    },
  });

  // FR-23.2, FR-23.3: how extended views open here, and the panes they are switched off for. An
  // answer of its own; if it can't be read, the canvas behaves as one nobody has set.
  const viewKey = [...key, 'view'] as const;
  const view = useQuery({
    queryKey: viewKey,
    queryFn: () => api.call(endpoints.canvasView, { params: { id: canvas.id } }),
  });
  const extendedView = (view.data ?? DEFAULT_CANVAS_VIEW).extended;

  const saveSettings = useMutation({
    mutationFn: async ({ extendedOpens, ...settings }: CanvasSettings) => {
      await flushLayout();
      const saved = await api.call(endpoints.updateCanvas, {
        params: { id: canvas.id },
        body: settings,
      });
      if (extendedOpens !== undefined)
        client.setQueryData<ViewSettings>(
          viewKey,
          await api.call(endpoints.putCanvasView, {
            params: { id: canvas.id },
            body: { opens: extendedOpens },
          }),
        );
      return saved;
    },
    onSuccess: async () => {
      setSettingsOpen(false);
      await Promise.all([client.invalidateQueries({ queryKey: key }), invalidateLists()]);
    },
  });

  const deleteCanvas = useMutation({
    mutationFn: () => api.call(endpoints.deleteCanvas, { params: { id: canvas.id } }),
    onSuccess: async () => {
      client.removeQueries({ queryKey: key });
      await invalidateLists();
      router.push('/');
    },
  });

  const updateInstance = (id: string, patch: Partial<Instance>) => {
    client.setQueryData<CanvasDetail>(key, (old) =>
      old === undefined
        ? old
        : { ...old, instances: old.instances.map((i) => (i.id === id ? { ...i, ...patch } : i)) },
    );
  };

  const setProps = (id: string, props: Record<string, unknown>) => {
    // The frame gets them at once (FR-05.3); the PATCH waits for typing to pause.
    updateInstance(id, { props: props as Instance['props'] });
    clearTimeout(propTimers.current.get(id));
    propTimers.current.set(
      id,
      setTimeout(() => {
        propTimers.current.delete(id);
        api
          .call(endpoints.updateInstance, {
            params: { id },
            body: { props: props as Instance['props'] },
          })
          .then(
            () => {
              setPanelError(undefined);
            },
            (error: unknown) => {
              setPanelError(`Props not saved: ${errorMessage(error)}`);
              void client.invalidateQueries({ queryKey: key });
            },
          );
      }, PROPS_SAVE_DELAY_MS),
    );
  };

  /** FR-23.3: this pane's own switch. Shown at once; put back if it can't be saved. */
  const setExtended = async (id: string, on: boolean) => {
    client.setQueryData<ViewSettings>(viewKey, (old) => {
      const now = (old ?? DEFAULT_CANVAS_VIEW).extended;
      const off = now.off.filter((other) => other !== id);
      return { extended: { ...now, off: on ? off : [...off, id] } };
    });
    try {
      client.setQueryData<ViewSettings>(
        viewKey,
        await api.call(endpoints.putCanvasView, {
          params: { id: canvas.id },
          body: { panes: { [id]: on } },
        }),
      );
      setPanelError(undefined);
    } catch (error) {
      setPanelError(`Extended view not saved: ${errorMessage(error)}`);
      void client.invalidateQueries({ queryKey: viewKey });
    }
  };

  const bind = async (id: string, slot: string, secretId: string | null) => {
    try {
      const result = await api.call(endpoints.putBindings, {
        params: { id },
        body: { slots: { [slot]: secretId } },
      });
      updateInstance(id, { bindings: result.slots });
      setPanelError(undefined);
    } catch (error) {
      setPanelError(`Binding not saved: ${errorMessage(error)}`);
    }
  };

  const geometry = (id: string, rect: Rect) => {
    const error = geometryError(items, id, rect, isBoard ? null : canvas.columns, boundsOf(id));
    if (error === undefined) commit(withRect(items, id, rect));
    return error;
  };

  /** Another placement of the same pane (OQ-132): same size, settings and keys, in the first free place. */
  const duplicate = useMutation({
    mutationFn: async (source: Instance) => {
      await flushLayout();
      const at = placement(items, { w: source.w, h: source.h }, canvas.columns);
      const made = await api.call(endpoints.createInstance, {
        params: { id: canvas.id },
        body: {
          paneId: source.paneId,
          w: source.w,
          h: source.h,
          ...(at === null ? {} : { x: at.x, y: at.y }),
        },
      });
      if (Object.keys(source.props).length > 0)
        await api.call(endpoints.updateInstance, {
          params: { id: made.id },
          body: { props: source.props },
        });
      // LR-59: keys go only to a version the user has seen. A copy starts on the pane's
      // newest version; if that isn't the one the original runs, the copy gets no keys here, and
      // asks for them like any new placement.
      if (Object.keys(source.bindings).length > 0 && made.versionNumber === source.versionNumber)
        await api.call(endpoints.putBindings, {
          params: { id: made.id },
          body: { slots: source.bindings },
        });
      // FR-23.3: a copy keeps the original's switch.
      if (extendedView.off.includes(source.id))
        await api.call(endpoints.putCanvasView, {
          params: { id: canvas.id },
          body: { panes: { [made.id]: false } },
        });
      return made.id;
    },
    onSuccess: (id) => {
      setChosenId(id);
    },
    onError: (error) => {
      toast({
        title: "Couldn't duplicate the pane",
        description: errorMessage(error),
        tone: 'danger',
      });
    },
    // A copy that was made but not fully set up is still on the canvas: show what is there.
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: key }), invalidateLists()]),
  });

  /** A quick size or a key on the chosen pane: done if the layout allows it, else said why. */
  const arrange = (id: string, rect: Rect) => {
    setNotice(geometry(id, rect));
  };
  const onPaneKey = (id: string, pressed: PaneKey) => {
    const at = placed.find((i) => i.id === id);
    if (at === undefined) return;
    const { x, y, w, h } = at;
    setChosenId(id);
    if (pressed.do === 'move') {
      // The canvas has a left edge and a top: a move past either does nothing, quietly.
      const to = { x: x + pressed.dx, y: y + pressed.dy, w, h };
      if (to.x >= 0 && to.y >= 0) arrange(id, to);
    } else if (pressed.do === 'resize') arrange(id, { x, y, w: w + pressed.dw, h: h + pressed.dh });
    else if (pressed.do === 'duplicate') duplicate.mutate(at);
    else if (pressed.do === 'remove') setRemovingId(id);
    else {
      setChosenId(undefined);
      setNotice(undefined);
    }
  };

  const openOptionsFor = (id: string) => {
    setPanelError(undefined);
    setSelectedId(id);
  };

  const selected = placed.find((i) => i.id === selectedId);
  const chosen = editing && !isBoard ? placed.find((i) => i.id === chosenId) : undefined;
  const chosenManifest = chosen === undefined ? undefined : manifests.get(chosen.id);
  const chosenSizes =
    chosenManifest === undefined ? undefined : quickSizes(chosenManifest.size, canvas.columns);
  const removing = placed.find((i) => i.id === removingId);

  // LR-59: placements with keys run the version they were connected to; a newer one waits.
  const paneList = useQuery({ queryKey: ['panes'], queryFn: () => api.call(endpoints.listPanes) });
  const newest = new Map((paneList.data ?? []).map((p) => [p.id, p.latestVersionNumber]));
  const [toUpdate, setToUpdate] = useState<PlacementToUpdate>();
  const waiting = (instance: Instance) => {
    const latest = newest.get(instance.paneId);
    return (
      Object.keys(instance.bindings).length > 0 &&
      instance.versionNumber !== null &&
      latest !== undefined &&
      latest !== null &&
      latest > instance.versionNumber
    );
  };

  const card = (
    instance: Instance,
    size: ReturnType<typeof frameSize>,
    /** Where the pane stands, on a dashboard: a board passes none, and has no extended views. */
    cell?: PaneExtended['cell'],
    stacked = false,
  ) => (
    <PaneCard
      instance={instance}
      size={size}
      extended={
        cell === undefined || isBoard
          ? undefined
          : {
              opens: extendedView.opens,
              off: extendedView.off.includes(instance.id),
              cell,
              stacked,
            }
      }
      bus={bus}
      minRefreshSeconds={minRefreshSeconds}
      editing={editing}
      onSelect={() => {
        openOptionsFor(instance.id);
      }}
      clickOpens={false}
      {...(isBoard
        ? {}
        : {
            chosen: editing && chosenId === instance.id,
            onChoose: () => {
              if (chosenId !== instance.id) setNotice(undefined);
              setChosenId(instance.id);
            },
          })}
      onShare={() => {
        setShare({ paneId: instance.id });
      }}
      onHost={(host) => {
        if (host === null) frames.delete(instance.id);
        else frames.set(instance.id, host);
      }}
      zoomGestures={isBoard && !(narrow && boardList)}
      paused={safe}
      {...(waiting(instance)
        ? {
            onNewVersion: () => {
              setToUpdate({
                instanceId: instance.id,
                paneId: instance.paneId,
                name: instance.paneName,
                version: instance.versionNumber ?? 0,
                gallerySlug: paneList.data?.find((p) => p.id === instance.paneId)?.gallerySlug,
              });
            },
          }
        : {})}
    />
  );

  return (
    <div className="flex min-h-screen flex-col md:min-h-0 md:h-screen">
      <CanvasHeader
        title={
          <EditableTitle
            name={canvas.name}
            label="Canvas name"
            maxLength={CANVAS.maxNameLength}
            onRename={(name) => {
              rename.mutate(name);
            }}
          />
        }
        name={canvas.name}
        dock={!isBoard}
        mode={mode}
        onMode={(m) => {
          setMode(m);
          if (m === 'view') {
            setSelectedId(undefined);
            setChosenId(undefined);
            setNotice(undefined);
          }
        }}
        narrow={narrow}
        status={STATUS_TEXT[status] ?? ''}
        canShare={placed.length > 0}
        onShare={() => {
          setShare({});
        }}
        tvHref={`/tv/${canvas.id}`}
        onAdd={() => {
          add.reset();
          setAddFrom(undefined);
          setAddOpen(true);
        }}
        onSettings={() => {
          saveSettings.reset();
          setSettingsOpen(true);
        }}
        boardList={isBoard && narrow ? { on: boardList, onChange: setBoardAsList } : undefined}
        section={
          isBoard && editing
            ? {
                onAdd: () => {
                  sectionRef.current?.();
                },
                off: sections.length >= BOARD.maxSections,
              }
            : undefined
        }
      />
      {safe && (
        <div
          role="status"
          className="mx-4 mt-3 flex flex-wrap items-center gap-3 rounded-control bg-surface px-4 py-2 text-sm shadow-card md:mx-6"
        >
          <span className="min-w-0 flex-1">
            Opened without running its panes. Start them one at a time; a pane’s Settings can remove
            it from the canvas.
          </span>
          <Button
            size="sm"
            onClick={() => {
              router.replace(`/c/${canvas.id}`);
            }}
          >
            Start all panes
          </Button>
        </div>
      )}
      {status === 'conflict' && (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-center gap-3 rounded-control bg-danger-soft px-4 py-2 text-sm ring-1 ring-danger ring-inset md:mx-6"
        >
          <span className="flex-1">{CONFLICT_MESSAGE}</span>
          <Button
            size="sm"
            onClick={() => {
              const saver = saverRef.current;
              if (saver !== null)
                void reloadLayout(client, key, saver, () => {
                  setLocal(null);
                  setLocalSections(null);
                });
            }}
          >
            Reload
          </Button>
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col pt-2 md:flex-row">
        <div
          ref={board}
          // FR-23: an extended pane stays inside this box, the canvas that is on screen.
          data-extended-bounds=""
          className={cx(
            'relative min-h-80 min-w-0',
            isBoard && !(narrow && boardList) ? 'flex overflow-hidden' : 'overflow-auto',
            // A board on a phone fills what is left of the screen under the two bars (OQ-116,
            // screen 9). A set height, not a flexible one: the page there is as tall as its
            // content, so "the space left over" was only the board's least, half the screen.
            isBoard && narrow && !boardList ? 'h-[calc(100dvh-152px)] flex-none' : 'flex-1',
          )}
        >
          {isBoard && !(narrow && boardList) ? (
            <BoardView
              canvasId={canvas.id}
              cellHeight={canvas.cellHeight}
              items={items}
              instances={placed}
              sections={sections}
              editing={editing}
              compact={narrow}
              boundsOf={boundsOf}
              renderCard={card}
              onCommit={commit}
              centreRef={centreRef}
              sectionRef={sectionRef}
              onOptions={openOptionsFor}
            />
          ) : canvas.instances.length === 0 ? (
            <div className="h-full overflow-y-auto p-4 md:p-6" style={dotBackground(dims, editing)}>
              <CanvasStart
                canvasId={canvas.id}
                canvasName={canvas.name}
                onBrowse={(from) => {
                  add.reset();
                  setAddFrom(from);
                  setAddOpen(true);
                }}
                before={flushLayout}
                onAdded={() => client.invalidateQueries({ queryKey: key })}
              />
            </div>
          ) : narrow ? (
            <ol aria-label="Panes" className="flex flex-col gap-0 p-1">
              {readingOrder(placed).map((instance) => (
                <li key={instance.id} style={{ height: instance.h * canvas.cellHeight }}>
                  {card(
                    instance,
                    frameSize(
                      instance,
                      gridDims(Math.max(width - 8, 1), instance.w, canvas.cellHeight),
                    ),
                    { width: Math.max(width - 8, 1) / instance.w, height: canvas.cellHeight },
                    true,
                  )}
                </li>
              ))}
            </ol>
          ) : width > 0 ? (
            <CanvasGrid
              dims={dims}
              items={items}
              editing={editing}
              onCommit={(next) => {
                setNotice(undefined);
                commit(next);
              }}
              renderItem={(id) => {
                const instance = placed.find((i) => i.id === id);
                return instance === undefined
                  ? null
                  : card(instance, frameSize(instance, dims), {
                      width: dims.cellWidth,
                      height: dims.cellHeight,
                    });
              }}
              chosenId={chosenId}
              onChoose={(id) => {
                setChosenId(id);
                setNotice(undefined);
              }}
              onPaneKey={onPaneKey}
              toolbar={
                chosen === undefined ? undefined : (
                  <PaneToolbar
                    name={chosen.paneName}
                    rect={chosen}
                    sizes={chosenSizes}
                    onSize={(size) => {
                      // A larger size may not fit where the pane is: it moves left to stay on
                      // the canvas, and is refused if another pane is in the way.
                      const x = Math.max(Math.min(chosen.x, canvas.columns - size.w), 0);
                      arrange(chosen.id, { x, y: chosen.y, ...size });
                    }}
                    onDuplicate={() => {
                      duplicate.mutate(chosen);
                    }}
                    duplicating={duplicate.isPending}
                    onOptions={() => {
                      openOptionsFor(chosen.id);
                    }}
                    onRemove={() => {
                      setRemovingId(chosen.id);
                    }}
                  />
                )
              }
            />
          ) : null}
        </div>
        {chosen !== undefined && <PaneKeysHint notice={notice} />}
      </div>
      {/* A layout changed elsewhere: the options step aside so "Reload" can be reached, and come
          back with the reloaded layout. */}
      {selected !== undefined && status !== 'conflict' && (
        <PaneDialog
          key={selected.id}
          instance={selected}
          gallerySlug={paneList.data?.find((p) => p.id === selected.paneId)?.gallerySlug}
          showGeometry={!narrow}
          onGeometry={(rect) => geometry(selected.id, rect)}
          onProps={(props) => {
            setProps(selected.id, props);
          }}
          onBind={(slot, secretId) => {
            void bind(selected.id, slot, secretId);
          }}
          // A board has no extended views (FR-23.5), so no switch for one either.
          {...(isBoard
            ? {}
            : {
                extended: {
                  on: !extendedView.off.includes(selected.id),
                  opens: extendedView.opens,
                  onChange: (on: boolean) => {
                    void setExtended(selected.id, on);
                  },
                },
              })}
          onRemove={() => {
            setSelectedId(undefined);
            remove.mutate(selected.id);
          }}
          onShare={() => {
            setSelectedId(undefined);
            setShare({ paneId: selected.id });
          }}
          onClose={() => {
            setSelectedId(undefined);
          }}
          error={panelError}
        />
      )}
      {removing !== undefined && (
        <RemovePaneDialog
          open
          onOpenChange={(open) => {
            if (!open) setRemovingId(undefined);
          }}
          name={removing.paneName}
          onRemove={() => {
            remove.mutate(removing.id);
          }}
        />
      )}
      <AddPaneDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onAdd={(paneId) => {
          add.mutate(paneId);
        }}
        adding={add.isPending}
        error={add.isError ? errorMessage(add.error) : undefined}
        canvasId={canvas.id}
        from={addFrom}
        beforeGalleryUse={flushLayout}
        onGalleryUsed={() => {
          setAddOpen(false);
        }}
      />
      {settingsOpen && (
        <CanvasSettingsDialog
          open
          onOpenChange={setSettingsOpen}
          canvasName={canvas.name}
          current={{
            columns: canvas.columns,
            cellHeight: canvas.cellHeight,
            kind: canvas.kind,
            extendedOpens: extendedView.opens,
          }}
          reach={isBoard ? 0 : Math.max(0, ...placed.map((i) => i.x + i.w))}
          onSave={(settings) => {
            saveSettings.mutate(settings);
          }}
          saving={saveSettings.isPending}
          onDelete={() => {
            deleteCanvas.mutate();
          }}
          deleting={deleteCanvas.isPending}
          error={
            saveSettings.isError
              ? errorMessage(saveSettings.error)
              : deleteCanvas.isError
                ? errorMessage(deleteCanvas.error)
                : undefined
          }
        />
      )}
      <InstanceUpdateDialog
        placement={toUpdate}
        canvasKey={key}
        onOpenChange={(open) => {
          if (!open) setToUpdate(undefined);
        }}
      />
      {share !== null && (
        <ShareDialog
          open
          onOpenChange={(open) => {
            if (!open) setShare(null);
          }}
          canvasName={canvas.name}
          panes={placed.map((i) => ({
            id: i.id,
            name: i.paneName,
            rect: { x: i.x, y: i.y, w: i.w, h: i.h },
          }))}
          paneId={share.paneId}
          frames={frames}
          cellAspect={(isBoard ? BOARD.cellWidth : dims.cellWidth) / canvas.cellHeight}
          cellHeight={canvas.cellHeight}
          plan={plan}
          userName={userName}
          canvasId={canvas.id}
        />
      )}
      {!editing && placed.length > 0 && (
        <ShareTip
          frames={frames}
          onShare={() => {
            setShare({});
          }}
        />
      )}
    </div>
  );
}
