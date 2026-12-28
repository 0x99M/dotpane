'use client';
// The live preview (FR-04.4, UI-BASIC §3.4; OQ-116, screen 11): the saved draft running in a
// real sandboxed frame (preview context, so dash.fetch uses the draft manifest and the preview
// bindings). One menu holds the size (three presets and a custom one), a reload button sits
// beside it, the pane has no name bar, and the preview's keys and settings are "Test values":
// a bar under the pane that opens on demand.
import type { LogEntry, FetchEntry } from '@dotpane/frame-host';
import {
  effectiveProps,
  type JsonValue,
  type Manifest,
  MANIFEST,
  type Pictures,
} from '@dotpane/shared';
import { Popover as P } from 'radix-ui';
import { useMemo, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Icon } from '../../components/ui/Icon.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { CARD_INSET, frameSize, gridDims } from '../canvas/grid.ts';
import { missingSlots } from '../canvas/pane-state.ts';
import { Bindings, PropsForm } from '../canvas/PaneDialog.tsx';
import { type PaneCode, PaneFrame } from '../panes/PaneFrame.tsx';

/** Preview cell size in px: a 12-column canvas at about 1,000 px, default cell height. */
export const PREVIEW_CELL = { width: 80, height: 64 } as const;

export const PRESETS: readonly (readonly [number, number])[] = [
  [3, 4],
  [4, 6],
  [6, 8],
];

/** A custom W×H, or why it's out of range (the manifest maximum: 24 × 40). */
export function customSize(w: string, h: string): { w: number; h: number } | { error: string } {
  const cols = Number(w);
  const rows = Number(h);
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1)
    return { error: 'Use whole numbers of at least 1.' };
  if (cols > MANIFEST.maxWidth || rows > MANIFEST.maxHeight)
    return { error: `At most ${String(MANIFEST.maxWidth)} × ${String(MANIFEST.maxHeight)}.` };
  return { w: cols, h: rows };
}

export interface PreviewPanelProps {
  paneId: string;
  paneName: string;
  /** The last saved draft's code; undefined until the draft is loaded. */
  code: PaneCode | undefined;
  /** The draft manifest, when it parses. */
  manifest: Manifest | undefined;
  /** What the pane's frame may load pictures from (SEC-32), as the api says for this pane. */
  pictures: Pictures;
  previewBindings: Readonly<Record<string, string>>;
  onBind: (slot: string, secretId: string | null) => void;
  minRefreshSeconds: number;
  onLog: (entry: LogEntry) => void;
  onError: (message: string) => void;
  onFetch: (entry: FetchEntry) => void;
}

/** V8 stacks start with "Name: message"; Firefox and WebKit stacks leave the message out. */
function errorText(error: { message: string; stack?: string }): string {
  if (error.stack === undefined) return error.message;
  return error.stack.startsWith(error.message) ? error.stack : `${error.message}\n${error.stack}`;
}

export function PreviewPanel(props: PreviewPanelProps) {
  const { paneId, paneName, code, manifest, previewBindings, onBind, minRefreshSeconds } = props;
  const [size, setSize] = useState({ w: 4, h: 6 });
  const [sizeOpen, setSizeOpen] = useState(false);
  const [customW, setCustomW] = useState('5');
  const [customH, setCustomH] = useState('5');
  const [customError, setCustomError] = useState<string>();
  const [reloads, setReloads] = useState(0);
  const [stopped, setStopped] = useState<string>();
  const [overrides, setOverrides] = useState<Record<string, unknown>>({});

  const frame = frameSize(size, gridDims(size.w * PREVIEW_CELL.width, size.w, PREVIEW_CELL.height));
  const propsValue = useMemo(
    () =>
      manifest === undefined
        ? {}
        : (effectiveProps(manifest, overrides) as Record<string, JsonValue>),
    [manifest, overrides],
  );
  const missing = manifest === undefined ? [] : missingSlots(manifest, previewBindings);
  // Open from the start when the preview can't run without a key; otherwise out of the way.
  const [valuesOpen, setValuesOpen] = useState(() => missing.length > 0);
  const keys = Object.keys(manifest?.secrets ?? {}).length;
  const settings = Object.keys(manifest?.props ?? {}).length;

  const applyCustom = () => {
    const result = customSize(customW, customH);
    if ('error' in result) setCustomError(result.error);
    else {
      setCustomError(undefined);
      setSize(result);
      setSizeOpen(false);
    }
  };
  const reload = () => {
    setStopped(undefined);
    setReloads((n) => n + 1);
  };
  const sizeText = `${String(size.w)} × ${String(size.h)} cells`;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-12 shrink-0 items-center gap-2 px-3">
        <span className="hidden pr-1 pl-1.5 text-[13px] font-bold lg:block">Preview</span>
        <P.Root open={sizeOpen} onOpenChange={setSizeOpen}>
          <P.Trigger asChild>
            <button
              type="button"
              aria-label={`Preview size: ${sizeText}`}
              className="flex h-9 items-center gap-1.5 rounded-pill bg-surface-muted px-3.5 text-[13px] font-bold hover:bg-border"
            >
              {sizeText}
              <Icon name="chevronDown" />
            </button>
          </P.Trigger>
          <P.Portal>
            <P.Content
              align="start"
              sideOffset={6}
              aria-label="Preview size"
              className="z-30 flex w-64 flex-col gap-3 rounded-card border border-border bg-surface p-3 shadow-overlay"
            >
              <div role="group" aria-label="Preview size" className="flex flex-col gap-1">
                {PRESETS.map(([w, h]) => {
                  const on = size.w === w && size.h === h;
                  return (
                    <button
                      key={`${String(w)}x${String(h)}`}
                      type="button"
                      aria-pressed={on}
                      aria-label={`${String(w)}×${String(h)}`}
                      onClick={() => {
                        setSize({ w, h });
                        setCustomError(undefined);
                        setSizeOpen(false);
                      }}
                      className={cx(
                        'flex h-10 items-center justify-between rounded-row px-2.5 text-sm',
                        on ? 'bg-surface-muted font-bold' : 'hover:bg-surface-muted',
                      )}
                    >
                      {w} × {h} cells
                      {on && <Icon name="check" />}
                    </button>
                  );
                })}
              </div>
              <form
                className="flex items-end gap-1.5 border-t border-border pt-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  applyCustom();
                }}
              >
                <Input
                  label="W"
                  type="number"
                  className="w-16"
                  value={customW}
                  onChange={(e) => {
                    setCustomW(e.target.value);
                  }}
                />
                <Input
                  label="H"
                  type="number"
                  className="w-16"
                  value={customH}
                  onChange={(e) => {
                    setCustomH(e.target.value);
                  }}
                />
                <Button size="sm" type="submit">
                  Apply
                </Button>
              </form>
              {customError !== undefined && (
                <p role="alert" className="text-xs text-danger">
                  {customError}
                </p>
              )}
            </P.Content>
          </P.Portal>
        </P.Root>
        <span className="flex-1" />
        <button
          type="button"
          aria-label="Reload the preview"
          title="Reload the preview"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-pill text-muted hover:bg-surface-muted hover:text-text"
          onClick={reload}
        >
          <Icon name="reload" />
        </button>
      </div>

      <div
        className="min-h-0 flex-1 overflow-auto bg-bg p-3"
        style={{
          backgroundImage: 'radial-gradient(circle, var(--color-grid-dot) 1px, transparent 1.5px)',
          backgroundSize: `${String(PREVIEW_CELL.width)}px ${String(PREVIEW_CELL.height)}px`,
        }}
      >
        <article
          aria-label={`Preview of ${paneName}`}
          className={cx(
            'relative overflow-hidden',
            manifest?.card !== false && 'rounded-pane bg-surface shadow-card',
          )}
          style={{
            // As on a canvas: the pane's frame is its cells less the gap round the card.
            width: size.w * PREVIEW_CELL.width - 2 * CARD_INSET,
            height: size.h * PREVIEW_CELL.height - 2 * CARD_INSET,
          }}
          data-preview-size={`${String(size.w)}x${String(size.h)}`}
        >
          {code !== undefined && (
            <PaneFrame
              key={reloads}
              title={`${paneName} (preview)`}
              context={{ type: 'preview', paneId }}
              code={code}
              props={propsValue}
              size={frame}
              minRefreshSeconds={minRefreshSeconds}
              network={manifest?.network ?? []}
              pictures={props.pictures}
              console="editor"
              interactive
              onLog={props.onLog}
              onFetch={props.onFetch}
              onError={(error) => {
                props.onError(errorText(error));
              }}
              onStopped={(message) => {
                setStopped(message);
                props.onError(`The preview stopped: ${message}`);
              }}
            />
          )}
          {stopped !== undefined && (
            <div
              role="alert"
              className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface p-3 text-center text-sm"
            >
              <p>This pane stopped: {stopped}</p>
              <Button size="sm" onClick={reload}>
                Reload
              </Button>
            </div>
          )}
        </article>
      </div>

      <section aria-label="Test values" className="flex max-h-[55%] min-h-0 shrink-0 flex-col">
        <div className="flex min-h-12 shrink-0 items-center gap-3 border-t border-border px-3">
          <span className="pr-1 pl-1.5 text-[13px] font-bold">Test values</span>
          {manifest === undefined ? (
            <span className="truncate text-xs text-muted">Waiting for manifest.json</span>
          ) : (
            <>
              <span className="text-xs font-bold whitespace-nowrap text-muted">
                Keys <span className="text-text">{keys}</span>
              </span>
              <span className="text-xs font-bold whitespace-nowrap text-muted">
                Settings <span className="text-text">{settings}</span>
              </span>
              {missing.length > 0 && !valuesOpen && (
                <span className="truncate text-xs font-semibold text-warning">
                  {missing.join(', ')} {missing.length === 1 ? 'has' : 'have'} no key
                </span>
              )}
            </>
          )}
          <span className="flex-1" />
          <button
            type="button"
            aria-label={valuesOpen ? 'Close the test values' : 'Open the test values'}
            aria-expanded={valuesOpen}
            aria-controls="test-values"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-pill text-muted hover:bg-surface-muted"
            onClick={() => {
              setValuesOpen((o) => !o);
            }}
          >
            <span className={cx('transition-transform', !valuesOpen && 'rotate-180')}>
              <Icon name="chevronDown" />
            </span>
          </button>
        </div>
        {valuesOpen && (
          <div id="test-values" className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5 pb-5">
            {manifest === undefined ? (
              <p className="text-sm text-muted">
                Fix manifest.json to set the preview’s keys and settings.
              </p>
            ) : (
              <>
                {missing.length > 0 && (
                  <p className="text-sm text-warning">
                    Bind {missing.join(', ')} below to use {missing.length === 1 ? 'it' : 'them'} in
                    the preview.
                  </p>
                )}
                {keys === 0 && settings === 0 && (
                  <p className="text-sm text-muted">
                    This pane declares no keys and no settings. Add them in manifest.json and they
                    show up here, to try the pane with.
                  </p>
                )}
                <Bindings
                  manifest={manifest}
                  bindings={previewBindings}
                  onBind={onBind}
                  legend="Keys for the preview"
                />
                <PropsForm
                  key={JSON.stringify(manifest.props)}
                  manifest={manifest}
                  stored={overrides}
                  onProps={setOverrides}
                  legend="Preview props"
                />
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
