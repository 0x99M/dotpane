'use client';
// The pane editor (UI-BASIC §3.4, FR-04.2–FR-04.6; OQ-116, screen 11; `revamp/Editor.dc.html`).
// A slim bar (back, the name, the draft's tag and save status, Versions, Add to a canvas, Save
// version, a "more" menu with Rename and Delete), then code and preview side by side over the
// whole height with a divider to drag. The console is a bar under the code that opens on demand;
// the side menu collapses itself while the editor is open. Under 1024px Code, Preview and
// Console are three tabs, each using the whole screen. The draft autosaves 800 ms after typing
// stops; the preview runs what was last saved, so the proxy sees the same manifest the frame was
// built from.
import type { FetchEntry, LogEntry } from '@dotpane/frame-host';
import {
  type Manifest,
  type PaneDetail,
  type PaneFrameDetail,
  type PaneFile,
  parseManifestText,
  type ValidationIssue,
} from '@dotpane/shared';
import { PANE } from '@dotpane/shared/constants';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { DropdownMenu as M } from 'radix-ui';
import { type KeyboardEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from 'react';

import { useSidebarOutOfTheWay } from '../../components/shell/collapsed.ts';
import { EditableTitle } from '../../components/shell/EditableTitle.tsx';
import { PageHeader } from '../../components/shell/PageHeader.tsx';
import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { EmptyState } from '../../components/ui/EmptyState.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, endpoints, errorMessage, isApiError } from '../../lib/api/index.ts';
import { useMediaQuery } from '../../lib/dom-hooks.ts';
import { useMe } from '../../lib/hooks.ts';
import { AddToCanvasDialog } from '../panes/AddToCanvasDialog.tsx';
import type { PaneCode } from '../panes/PaneFrame.tsx';
import { RenamePaneDialog } from '../panes/RenamePaneDialog.tsx';
import { type AutosaveStatus, type Draft, DraftAutosaver } from './autosave.ts';
import { ConsolePanel, type ConsoleView } from './ConsolePanel.tsx';
import { appendLine, type ConsoleLine, formatFetch, formatLog } from './console.ts';
import { issuesFromError, locateJsonPath, PANE_FILES } from './issues.ts';
import { CodeEditor, type CodeEditorHandle } from './monaco/CodeEditor.tsx';
import { DeletePaneDialog } from '../panes/DeletePaneDialog.tsx';
import { LockedPaneView } from './LockedPaneView.tsx';
import { PreviewPanel } from './PreviewPanel.tsx';
import { VersionsDialog } from './VersionsDialog.tsx';

export const paneKey = (paneId: string) => ['panes', paneId] as const;

export function EditorView({ paneId }: { paneId: string }) {
  const pane = useQuery({
    queryKey: paneKey(paneId),
    queryFn: () => api.call(endpoints.getPane, { params: { id: paneId } }),
    // The editor owns the draft once loaded; refetching would not replace what's typed.
    staleTime: Infinity,
  });
  const me = useMe();

  if (pane.isError && isApiError(pane.error, 'NOT_FOUND'))
    return (
      <>
        <PageHeader title="Pane not found" />
        <div className="p-4 md:p-6">
          <EmptyState
            title="This pane doesn't exist"
            description="It may have been deleted, or it belongs to someone else."
            action={
              <Link href="/panes" className={buttonClasses('primary')}>
                Go to My panes
              </Link>
            }
          />
        </div>
      </>
    );
  // LR-71: an error screen only when there is nothing to show; a failed refetch must not replace
  // an editor with unsaved typing in it.
  if ((pane.isError && pane.data === undefined) || (me.isError && me.data === undefined))
    return (
      <div className="p-4 md:p-6">
        <ErrorState
          message={errorMessage(pane.error ?? me.error)}
          onRetry={() => {
            void pane.refetch();
            void me.refetch();
          }}
        />
      </div>
    );
  if (pane.data === undefined || me.data === undefined)
    return (
      <div
        className="flex flex-col gap-4 p-4 md:p-6"
        role="progressbar"
        aria-busy="true"
        aria-label="Loading pane"
      >
        <Skeleton className="h-8 w-60" />
        <Skeleton className="h-96" />
      </div>
    );
  const { draft } = pane.data;
  if (pane.data.locked || draft === null) return <LockedPaneView pane={pane.data} />;
  return (
    <Workspace
      key={paneId}
      pane={{ ...pane.data, draft }}
      minRefreshSeconds={me.data.limits.minRefreshSeconds}
    />
  );
}

const draftFiles = (draft: Draft): Record<PaneFile, string> => ({
  'index.html': draft.html,
  'style.css': draft.css,
  'component.js': draft.js,
  'manifest.json': draft.manifest,
});

const toDraft = (files: Record<PaneFile, string>): Draft => ({
  html: files['index.html'],
  css: files['style.css'],
  js: files['component.js'],
  manifest: files['manifest.json'],
});

const STATUS: Record<AutosaveStatus, string> = {
  saved: 'Saved',
  pending: 'Unsaved changes',
  saving: 'Saving…',
  failed: 'Save failed',
};

/** "Draft · last saved v3" (UI-BASIC §3.4). */
export function versionLabel(versions: readonly { number: number }[]): string {
  const latest = versions.reduce((max, v) => Math.max(max, v.number), 0);
  return latest === 0 ? 'Draft · no saved version yet' : `Draft · last saved v${String(latest)}`;
}

function FileTabs({ active, onSelect }: { active: PaneFile; onSelect: (file: PaneFile) => void }) {
  const refs = useRef(new Map<PaneFile, HTMLButtonElement>());
  const onKey = (e: KeyboardEvent, index: number) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const next = PANE_FILES[(index + step + PANE_FILES.length) % PANE_FILES.length] ?? active;
    onSelect(next);
    refs.current.get(next)?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label="Files"
      className="flex shrink-0 gap-1 overflow-x-auto px-3 pt-3 pb-2"
    >
      {PANE_FILES.map((file, index) => (
        <button
          key={file}
          ref={(el) => {
            if (el === null) refs.current.delete(file);
            else refs.current.set(file, el);
          }}
          type="button"
          role="tab"
          id={`tab-${file}`}
          aria-selected={file === active}
          aria-controls="editor-panel"
          tabIndex={file === active ? 0 : -1}
          onClick={() => {
            onSelect(file);
          }}
          onKeyDown={(e) => {
            onKey(e, index);
          }}
          className={cx(
            'min-h-9 rounded-pill px-3.5 font-mono text-xs font-medium whitespace-nowrap',
            file === active
              ? 'bg-text text-on-dark'
              : 'text-muted hover:bg-surface-muted hover:text-text',
          )}
        >
          {file}
        </button>
      ))}
    </div>
  );
}

/** Code and preview side by side from this width; under it, one at a time. */
export const WIDE_QUERY = '(min-width: 1024px)';

// How much of the width the code takes, in percent; the choice is kept in this browser.
const SPLIT = { key: 'dp.editor.split', min: 30, max: 75, initial: 58 } as const;
const clampSplit = (n: number) => Math.min(SPLIT.max, Math.max(SPLIT.min, Math.round(n)));

function readSplit(): number {
  if (typeof window === 'undefined') return SPLIT.initial;
  try {
    const stored = Number(window.localStorage.getItem(SPLIT.key));
    return Number.isFinite(stored) && stored > 0 ? clampSplit(stored) : SPLIT.initial;
  } catch {
    return SPLIT.initial;
  }
}

function keepSplit(split: number): void {
  try {
    window.localStorage.setItem(SPLIT.key, String(split));
  } catch {
    // Storage is blocked: the divider still works for this visit.
  }
}

const VIEWS = [
  ['code', 'Code'],
  ['preview', 'Preview'],
  ['console', 'Console'],
] as const;
type View = (typeof VIEWS)[number][0];

const MENU =
  'z-30 min-w-52 rounded-card border border-border bg-surface p-2 text-text shadow-overlay';
const MENU_ITEM =
  'flex h-10 cursor-pointer items-center gap-3 rounded-row px-2.5 text-sm outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45 data-[highlighted]:bg-surface-muted';
const ROUND =
  'grid h-10 w-10 shrink-0 place-items-center rounded-pill bg-surface shadow-card hover:bg-surface-muted data-[state=open]:bg-text data-[state=open]:text-on-dark';

/** A pane whose code the editor can open (not a locked Gallery copy, FR-13.5). */
/** The pane as `GET /v1/panes/:id?frame=1` gives it: with what its preview may load (SEC-32). */
type OpenPane = PaneFrameDetail & { draft: NonNullable<PaneDetail['draft']> };

function Workspace({ pane, minRefreshSeconds }: { pane: OpenPane; minRefreshSeconds: number }) {
  const client = useQueryClient();
  const toast = useToast();
  const [files, setFiles] = useState(() => draftFiles(pane.draft));
  const filesRef = useRef(files);
  const [savedCode, setSavedCode] = useState<PaneCode>(() => ({
    html: pane.draft.html,
    css: pane.draft.css,
    js: pane.draft.js,
  }));
  const [savedManifest, setSavedManifest] = useState(pane.draft.manifest);
  const [status, setStatus] = useState<AutosaveStatus>('saved');
  // LR-71: why the last save was refused, in the api's words.
  const [saveError, setSaveError] = useState<string | undefined>(undefined);
  // LR-71: the draft time this editor last loaded or saved. A save based on an older one (another
  // tab or an agent saved since) is refused, and the user chooses: reload, or keep this text.
  const basedOn = useRef<string | null | undefined>(pane.draftUpdatedAt);
  const [conflict, setConflict] = useState(false);
  const [active, setActive] = useState<PaneFile>('component.js');
  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [lines, setLines] = useState<ConsoleLine[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [adding, setAdding] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleView, setConsoleView] = useState<ConsoleView>('all');
  const [view, setView] = useState<View>('code');
  // The workspace is drawn only once the pane has loaded, in the browser, so storage is there.
  const [split, setSplit] = useState<number>(readSplit);
  const wide = useMediaQuery(WIDE_QUERY);
  const area = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  useSidebarOutOfTheWay();
  const editor = useRef<CodeEditorHandle>(null);
  const saverRef = useRef<DraftAutosaver | null>(null);
  const lineId = useRef(0);
  const key = paneKey(pane.id);

  useEffect(() => {
    const saver = new DraftAutosaver({
      save: async (draft) => {
        const saved = await api.call(endpoints.saveDraft, {
          params: { id: pane.id },
          body: { ...draft, basedOn: basedOn.current },
        });
        basedOn.current = saved.draftUpdatedAt;
        return saved;
      },
      onStatus: (s) => {
        setStatus(s);
        if (s !== 'failed') {
          setSaveError(undefined);
          setConflict(false);
        }
      },
      onError: (error) => {
        setSaveError(errorMessage(error));
        setConflict(isApiError(error, 'DRAFT_CONFLICT'));
      },
      onSaved: (draft) => {
        setSavedCode({ html: draft.html, css: draft.css, js: draft.js });
        setSavedManifest(draft.manifest);
        client.setQueryData<PaneDetail>(paneKey(pane.id), (old) =>
          old === undefined ? old : { ...old, draft },
        );
      },
    });
    saverRef.current = saver;
    // LR-71: leaving the page with typing not saved yet asks first.
    const warn = (event: BeforeUnloadEvent) => {
      if (saver.clean) return;
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      saverRef.current = null;
      void saver.flush().finally(() => {
        saver.dispose();
      });
    };
  }, [pane.id, client]);

  const onChange = (file: PaneFile, text: string) => {
    const next = { ...filesRef.current, [file]: text };
    filesRef.current = next;
    setFiles(next);
    saverRef.current?.change(toDraft(next));
  };

  const parsed = useMemo(() => parseManifestText(savedManifest), [savedManifest]);
  const manifest: Manifest | undefined = parsed.ok ? parsed.value : undefined;

  const log = (kind: ConsoleLine['kind'], text: string, level?: LogEntry['level']) => {
    lineId.current += 1;
    const line: ConsoleLine = {
      id: lineId.current,
      kind,
      text,
      at: Date.now(),
      ...(level === undefined ? {} : { level }),
    };
    setLines((current) => appendLine(current, line));
  };

  const rename = useMutation({
    mutationFn: (name: string) =>
      api.call(endpoints.renamePane, { params: { id: pane.id }, body: { name } }),
    onSuccess: (detail) => {
      client.setQueryData<PaneDetail>(key, (old) =>
        old === undefined ? old : { ...old, name: detail.name },
      );
      void client.invalidateQueries({ queryKey: ['panes'], exact: true });
    },
    onError: (error) => {
      toast({
        title: "Couldn't rename the pane",
        description: errorMessage(error),
        tone: 'danger',
      });
    },
  });

  const saveVersion = useMutation({
    mutationFn: async () => {
      const saver = saverRef.current;
      if (saver !== null) {
        await saver.flush();
        if (!saver.clean) throw new Error('The draft is not saved yet. Retry saving first.');
      }
      return api.call(endpoints.saveVersion, { params: { id: pane.id } });
    },
    onSuccess: async (result) => {
      setIssues([]);
      toast({
        title: result.created
          ? `Saved v${String(result.number)}`
          : `No changes since v${String(result.number)}`,
        tone: 'success',
      });
      await Promise.all([
        client.invalidateQueries({ queryKey: key }),
        client.invalidateQueries({ queryKey: ['panes'], exact: true }),
        // Placed instances follow the latest version (FR-04.7).
        client.invalidateQueries({ queryKey: ['runtime'] }),
      ]);
    },
    onError: (error) => {
      const found = issuesFromError(error);
      if (found !== undefined) {
        // The problems are listed in the console, which opens on them.
        setIssues(found);
        setConsoleOpen(true);
        setConsoleView('problems');
        setView('console');
      } else
        toast({
          title: "Couldn't save a version",
          description:
            error instanceof Error && !isApiError(error) ? error.message : errorMessage(error),
          tone: 'danger',
        });
    },
  });

  const bind = async (slot: string, secretId: string | null) => {
    try {
      const result = await api.call(endpoints.putPreviewBindings, {
        params: { id: pane.id },
        body: { slots: { [slot]: secretId } },
      });
      client.setQueryData<PaneDetail>(key, (old) =>
        old === undefined ? old : { ...old, previewBindings: result.slots },
      );
    } catch (error) {
      toast({
        title: "Couldn't set the key",
        description: errorMessage(error),
        tone: 'danger',
      });
    }
  };

  const reveal = (issue: ValidationIssue) => {
    const position =
      issue.file === 'manifest.json'
        ? locateJsonPath(filesRef.current['manifest.json'], issue.path)
        : { line: 1, column: 1 };
    setActive(issue.file);
    setView('code');
    editor.current?.reveal(issue.file, position);
  };

  const dragTo = (event: PointerEvent<HTMLDivElement>) => {
    const box = area.current?.getBoundingClientRect();
    if (!dragging.current || box === undefined || box.width === 0) return;
    setSplit(clampSplit(((event.clientX - box.left) / box.width) * 100));
  };
  const nudge = (event: KeyboardEvent<HTMLDivElement>) => {
    const next =
      event.key === 'ArrowLeft'
        ? split - 2
        : event.key === 'ArrowRight'
          ? split + 2
          : event.key === 'Home'
            ? SPLIT.min
            : event.key === 'End'
              ? SPLIT.max
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setSplit(clampSplit(next));
    keepSplit(clampSplit(next));
  };
  const hasVersion = pane.versions.length > 0;
  const alarms = issues.length + lines.filter((l) => l.kind === 'error').length;

  return (
    <div className="flex h-[calc(100dvh-68px)] min-h-0 flex-col md:h-screen">
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3 pb-2 lg:px-6 lg:pt-4 lg:pb-3">
        <Link
          href="/panes"
          aria-label="Back to My panes"
          title="Back to My panes"
          className={ROUND}
        >
          <Icon name="back" />
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-lg font-extrabold tracking-[-0.02em] lg:flex-none lg:text-xl">
          <EditableTitle
            name={pane.name}
            label="Pane name"
            maxLength={PANE.maxNameLength}
            onRename={(name) => {
              rename.mutate(name);
            }}
          />
        </h1>
        <span className="hidden rounded-pill bg-surface px-2.5 py-1 text-xs font-bold whitespace-nowrap text-muted lg:inline">
          {versionLabel(pane.versions)}
        </span>
        {/* A phone has no room for "Saved": there it shows only what needs attention. */}
        <span
          className={cx(
            'flex items-center gap-1 text-xs max-lg:order-last max-lg:basis-full',
            status === 'failed' ? 'text-danger' : 'text-muted',
            status === 'saved' && 'max-lg:sr-only',
          )}
          aria-live="polite"
        >
          {status === 'saved' && <Icon name="check" size={14} />}
          {STATUS[status]}
          {status === 'failed' && saveError !== undefined && `: ${saveError}`}
        </span>
        {status === 'failed' && conflict && (
          <span className="flex gap-2 max-lg:order-last">
            <Button
              size="sm"
              onClick={() => {
                window.location.reload();
              }}
            >
              Reload
            </Button>
            <Button
              size="sm"
              onClick={() => {
                // Save this text over the other change.
                basedOn.current = undefined;
                void saverRef.current?.retry();
              }}
            >
              Keep mine
            </Button>
          </span>
        )}
        {status === 'failed' && !conflict && (
          <span className="max-lg:order-last">
            <Button
              size="sm"
              onClick={() => {
                void saverRef.current?.retry();
              }}
            >
              Retry
            </Button>
          </span>
        )}
        <span className="hidden flex-1 lg:block" />
        {/* Beside the name from 1024px; in the "more" menu under it. */}
        <span className="hidden items-center gap-2 lg:flex">
          {hasVersion && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setVersionsOpen(true);
              }}
            >
              Versions
            </Button>
          )}
          <Button
            size="sm"
            disabled={!hasVersion}
            title={hasVersion ? undefined : 'Save a version first: a canvas shows a saved version.'}
            onClick={() => {
              setAdding(true);
            }}
          >
            Add to a canvas
          </Button>
        </span>
        <Button
          size="sm"
          variant="primary"
          loading={saveVersion.isPending}
          onClick={() => {
            saveVersion.mutate();
          }}
        >
          Save version
        </Button>
        <M.Root>
          <M.Trigger asChild>
            <button type="button" aria-label="More for this pane" className={ROUND}>
              <Icon name="more" />
            </button>
          </M.Trigger>
          <M.Portal>
            <M.Content align="end" sideOffset={6} className={MENU}>
              {hasVersion && (
                <M.Item
                  className={cx(MENU_ITEM, 'lg:hidden')}
                  onSelect={() => {
                    setVersionsOpen(true);
                  }}
                >
                  Versions
                </M.Item>
              )}
              <M.Item
                className={cx(MENU_ITEM, 'lg:hidden')}
                disabled={!hasVersion}
                onSelect={() => {
                  setAdding(true);
                }}
              >
                Add to a canvas
              </M.Item>
              <M.Item
                className={MENU_ITEM}
                onSelect={() => {
                  setRenaming(true);
                }}
              >
                Rename
              </M.Item>
              <M.Separator className="mx-1 my-1.5 h-px bg-border" />
              <M.Item
                className={cx(MENU_ITEM, 'text-danger')}
                onSelect={() => {
                  setDeleting(true);
                }}
              >
                Delete…
              </M.Item>
            </M.Content>
          </M.Portal>
        </M.Root>
      </header>

      <div
        role="tablist"
        aria-label="What to show"
        className="mx-4 mb-2 flex shrink-0 gap-1 rounded-pill bg-surface p-1 shadow-card lg:hidden"
      >
        {VIEWS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={view === value}
            aria-controls={`editor-${value}`}
            className={cx(
              'flex h-10 flex-1 items-center justify-center gap-1.5 rounded-pill text-[13px] font-bold',
              view === value ? 'bg-text text-on-dark' : 'text-muted',
            )}
            onClick={() => {
              setView(value);
            }}
          >
            {label}
            {value === 'console' && alarms > 0 && (
              <span className="rounded-pill bg-danger-soft px-1.5 text-xs text-danger">
                {alarms}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 flex-col px-4 pb-4 lg:px-6 lg:pb-6">
        <div
          ref={area}
          className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-rows-[minmax(0,1fr)_auto]"
          style={{
            gridTemplateColumns: `minmax(0, ${String(split)}fr) 16px minmax(0, ${String(100 - split)}fr)`,
          }}
        >
          <section
            id="editor-code"
            aria-label="Code"
            className={cx(
              'min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-card bg-surface shadow-card',
              'lg:col-start-1 lg:row-start-1 lg:flex lg:rounded-b-none',
              view === 'code' ? 'flex' : 'hidden',
            )}
          >
            <FileTabs active={active} onSelect={setActive} />
            <div
              id="editor-panel"
              role="tabpanel"
              aria-labelledby={`tab-${active}`}
              className="min-h-0 flex-1"
            >
              <CodeEditor ref={editor} files={files} active={active} onChange={onChange} />
            </div>
          </section>
          <div
            id="editor-console"
            className={cx(
              'min-h-0 min-w-0 overflow-hidden rounded-card bg-surface shadow-card',
              'lg:col-start-1 lg:row-start-2 lg:flex lg:flex-none lg:flex-col lg:rounded-t-none lg:border-t lg:border-border',
              view === 'console' ? 'flex flex-1 flex-col' : 'hidden',
            )}
          >
            <ConsolePanel
              lines={lines}
              issues={issues}
              onReveal={reveal}
              onClear={() => {
                setLines([]);
              }}
              open={consoleOpen}
              view={consoleView}
              onShow={(open, next) => {
                setConsoleOpen(open);
                if (next !== undefined) setConsoleView(next);
              }}
              fill={!wide}
            />
          </div>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Divider between code and preview"
            aria-valuenow={split}
            aria-valuemin={SPLIT.min}
            aria-valuemax={SPLIT.max}
            tabIndex={0}
            className="group hidden cursor-col-resize touch-none items-center justify-center outline-none lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:flex"
            onPointerDown={(event) => {
              dragging.current = true;
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={dragTo}
            onPointerUp={() => {
              dragging.current = false;
              keepSplit(split);
            }}
            onPointerCancel={() => {
              dragging.current = false;
            }}
            onKeyDown={nudge}
          >
            <span className="h-10 w-1 rounded-pill bg-border-strong group-hover:bg-muted group-focus-visible:bg-text" />
          </div>
          <section
            id="editor-preview"
            aria-label="Preview"
            className={cx(
              'min-h-0 min-w-0 flex-1 overflow-hidden rounded-card bg-surface shadow-card',
              'lg:col-start-3 lg:row-span-2 lg:row-start-1 lg:block',
              view === 'preview' ? 'block' : 'hidden',
            )}
          >
            <PreviewPanel
              paneId={pane.id}
              paneName={pane.name}
              code={savedCode}
              manifest={manifest}
              pictures={pane.pictures}
              previewBindings={pane.previewBindings}
              onBind={(slot, secretId) => {
                void bind(slot, secretId);
              }}
              minRefreshSeconds={minRefreshSeconds}
              onLog={(entry: LogEntry) => {
                log(entry.level === 'error' ? 'error' : 'log', formatLog(entry), entry.level);
              }}
              onError={(message) => {
                log('error', message);
              }}
              onFetch={(entry: FetchEntry) => {
                log('network', formatFetch(entry));
              }}
            />
          </section>
        </div>
      </div>
      <VersionsDialog
        paneId={pane.id}
        versions={pane.versions}
        open={versionsOpen}
        onOpenChange={setVersionsOpen}
        onOpen={(number, opened) => {
          editor.current?.replaceAll(opened);
          toast({
            title: `Opened v${String(number)} in the editor`,
            description: 'Save version to make it the latest.',
            tone: 'success',
          });
        }}
      />
      <AddToCanvasDialog
        pane={adding ? pane : undefined}
        onOpenChange={(open) => {
          if (!open) setAdding(false);
        }}
      />
      <RenamePaneDialog
        pane={renaming ? pane : undefined}
        onOpenChange={(open) => {
          if (!open) setRenaming(false);
        }}
      />
      <DeletePaneDialog
        pane={pane}
        open={deleting}
        onOpenChange={setDeleting}
        onDeleted={() => {
          saverRef.current?.dispose();
        }}
      />
    </div>
  );
}
