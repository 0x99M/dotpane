'use client';
// Canvas settings (OQ-116, screen 6, made compact in OQ-122; UI-BASIC §3.2, FR-02.1, FR-02.2;
// `docs/design/app/revamp/CanvasSettingsCompact.dc.html`): the name, the kind (FR-03.7) in one
// slim row, the grid as plain choices beside their labels with a drawing of it, and a bar that
// stays in view with Delete, Cancel and Save. A choice that would push a pane off the grid can't
// be picked, and says why.
import type { CanvasKind, ExtendedOpens } from '@dotpane/shared';
import { CANVAS } from '@dotpane/shared/constants';
import { type SubmitEvent, useState } from 'react';

import { KindPicker } from '../../components/shell/KindPicker.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Dialog, DialogBar, QUIET_ACTION } from '../../components/ui/Dialog.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Input } from '../../components/ui/Input.tsx';

export interface CanvasSettings {
  columns: number;
  cellHeight: number;
  kind?: CanvasKind;
  /** Sent only when it changed. */
  name?: string;
  /**
   * FR-23.2: how panes' extended views open on this canvas. In `current` it is what the canvas
   * has now (left out where the canvas has no such setting to show); saved only when it changed.
   */
  extendedOpens?: ExtendedOpens;
}

/** FR-23.2: the three ways, and what each one means, in a sentence under the choices. */
const OPENS_CHOICES: readonly (readonly [ExtendedOpens, string, string])[] = [
  [
    'hover',
    'On hover',
    'A pane with an extended view opens it when the pointer rests on the pane for a moment, or from the button in its corner. On a touch screen, from the button.',
  ],
  [
    'button',
    'From a button',
    'A pane with an extended view opens it from the button in its corner.',
  ],
  ['off', 'Off', 'Every pane stays at its own size.'],
];

const COLUMN_CHOICES = [
  ['Few', 6],
  ['Normal', 12],
  ['Many', 24],
] as const;
const ROW_CHOICES = [
  ['Short', 48],
  ['Normal', 64],
  ['Tall', 96],
] as const;

/** Field errors for the settings form (FR-02.2 limits); empty when valid. */
export function settingsErrors(
  columns: string,
  cellHeight: string,
  /** The furthest column a pane reaches on this dashboard: fewer columns can't hold it. */
  reach = 0,
): Partial<Record<'columns' | 'cellHeight', string>> {
  const errors: Partial<Record<'columns' | 'cellHeight', string>> = {};
  const c = Number(columns);
  const h = Number(cellHeight);
  if (!Number.isInteger(c) || c < CANVAS.minColumns || c > CANVAS.maxColumns)
    errors.columns = `Between ${String(CANVAS.minColumns)} and ${String(CANVAS.maxColumns)}`;
  else if (c < reach) errors.columns = tooFew(c, reach);
  if (!Number.isInteger(h) || h < CANVAS.minCellHeight || h > CANVAS.maxCellHeight)
    errors.cellHeight = `Between ${String(CANVAS.minCellHeight)} and ${String(CANVAS.maxCellHeight)} px`;
  return errors;
}

const tooFew = (columns: number, reach: number) =>
  `${String(columns)} columns isn’t possible: a pane on this canvas reaches column ${String(reach)}.`;

const CHOICE =
  'h-10 flex-1 rounded-pill px-2 text-[13px] font-bold whitespace-nowrap disabled:cursor-not-allowed';

// A setting's name beside its choices from 640px up, above them on a phone; what belongs to the
// choices (a note, a field for an exact number) lines up under them.
const ROW = 'flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3';
const ROW_LABEL = 'text-xs font-semibold text-muted sm:w-[104px] sm:shrink-0 sm:text-[13px]';
const UNDER_CHOICES = 'sm:pl-[116px]';

/** A row of named sizes and "Other…", which opens a field for an exact number. */
function Choices({
  legend,
  choices,
  value,
  onValue,
  other,
  onOther,
  disabledBelow = 0,
}: {
  legend: string;
  choices: readonly (readonly [string, number])[];
  value: string;
  onValue: (value: string) => void;
  other: boolean;
  onOther: () => void;
  disabledBelow?: number;
}) {
  return (
    <div
      role="group"
      aria-label={legend}
      className="grid grid-cols-2 gap-0.5 rounded-[24px] bg-surface-muted p-1 sm:flex sm:flex-1 sm:rounded-pill"
    >
      {choices.map(([name, n]) => {
        const on = !other && value === String(n);
        const off = n < disabledBelow;
        return (
          <button
            key={n}
            type="button"
            aria-pressed={on}
            disabled={off}
            onClick={() => {
              onValue(String(n));
            }}
            className={cx(
              CHOICE,
              on ? 'bg-text text-on-dark' : 'text-text hover:bg-border',
              off && 'text-muted line-through opacity-60 hover:bg-transparent',
            )}
          >
            {name} · {n}
          </button>
        );
      })}
      <button
        type="button"
        aria-pressed={other}
        onClick={onOther}
        className={cx(CHOICE, other ? 'bg-text text-on-dark' : 'text-text hover:bg-border')}
      >
        Other…
      </button>
    </div>
  );
}

/** The grid as the canvas draws it: a dot at each corner, and a pane 4 columns by 3 rows. */
function GridDrawing({ columns, cellHeight }: { columns: number; cellHeight: number }) {
  const col = 100 / columns;
  // Half size. The drawing is as tall as its pane of three rows needs, up to the tallest choice's.
  const row = cellHeight / 2;
  return (
    <div
      aria-hidden="true"
      data-testid="grid-drawing"
      className="relative overflow-hidden rounded-control bg-bg"
      style={{
        height: Math.min(row * 3 + 14, 160),
        backgroundImage: 'radial-gradient(var(--color-grid-dot-strong) 1.2px, transparent 1.2px)',
        backgroundSize: `${String(col)}% ${String(row)}px`,
        backgroundPosition: `${String(col / -2)}% ${String(row / -2)}px`,
      }}
    >
      <div
        className="absolute top-0 left-0 rounded-[10px] bg-surface shadow-card"
        style={{
          width: `calc(${String(col * Math.min(4, columns))}% - 6px)`,
          height: row * 3 - 6,
          margin: 3,
        }}
      />
    </div>
  );
}

export interface CanvasSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canvasName: string;
  current: CanvasSettings;
  /** A dashboard's furthest pane edge, in columns (0 for none): the least columns it can have. */
  reach?: number;
  onSave: (settings: CanvasSettings) => void;
  saving: boolean;
  onDelete: () => void;
  deleting: boolean;
  error?: string | undefined;
}

const isChoice = (choices: readonly (readonly [string, number])[], value: number) =>
  choices.some(([, n]) => n === value);

export function CanvasSettingsDialog(props: CanvasSettingsDialogProps) {
  const { open, onOpenChange, canvasName, current, onSave, saving, onDelete, deleting, error } =
    props;
  const [name, setName] = useState(canvasName);
  const [columns, setColumns] = useState(String(current.columns));
  const [cellHeight, setCellHeight] = useState(String(current.cellHeight));
  const [otherColumns, setOtherColumns] = useState(!isChoice(COLUMN_CHOICES, current.columns));
  const [otherRows, setOtherRows] = useState(!isChoice(ROW_CHOICES, current.cellHeight));
  const [kind, setKind] = useState<CanvasKind>(current.kind ?? 'dashboard');
  const [opens, setOpens] = useState<ExtendedOpens>(current.extendedOpens ?? 'hover');
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Panes on a board aren't held to columns; they are once it becomes a dashboard, which the
  // api checks when it is saved.
  const reach = kind === 'dashboard' && current.kind !== 'board' ? (props.reach ?? 0) : 0;
  const errors = settingsErrors(columns, cellHeight, reach);
  const trimmed = name.trim();
  const valid = Object.keys(errors).length === 0 && trimmed !== '';
  const blocked = COLUMN_CHOICES.find(([, n]) => n < reach);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!valid) return;
    onSave({
      columns: Number(columns),
      cellHeight: Number(cellHeight),
      ...(kind === (current.kind ?? 'dashboard') ? {} : { kind }),
      ...(trimmed === canvasName ? {} : { name: trimmed }),
      ...(current.extendedOpens === undefined || opens === current.extendedOpens
        ? {}
        : { extendedOpens: opens }),
    });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange} title="Canvas settings" size="medium" ruled>
        <form onSubmit={submit} className="flex flex-col gap-5">
          <Input
            label="Name"
            value={name}
            maxLength={CANVAS.maxNameLength}
            onChange={(e) => {
              setName(e.target.value);
            }}
            {...(trimmed === '' ? { error: 'Give the canvas a name.' } : {})}
          />
          {current.kind !== undefined && (
            <div className="flex flex-col gap-2">
              <KindPicker value={kind} onChange={setKind} compact />
              {kind === 'dashboard' && current.kind === 'board' && (
                <p className="text-xs text-muted">
                  Every pane must fit the columns from the top-left, and sections are removed.
                </p>
              )}
            </div>
          )}
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 text-[13px] font-bold">Grid</legend>
            {kind === 'dashboard' && (
              <div className="flex flex-col gap-1.5">
                <div className={ROW}>
                  <span className={ROW_LABEL}>Columns</span>
                  <Choices
                    legend="Columns"
                    choices={COLUMN_CHOICES}
                    value={columns}
                    onValue={(value) => {
                      setOtherColumns(false);
                      setColumns(value);
                    }}
                    other={otherColumns}
                    onOther={() => {
                      setOtherColumns(true);
                    }}
                    disabledBelow={reach}
                  />
                </div>
                {blocked !== undefined && (
                  <p className={cx('text-xs text-muted', UNDER_CHOICES)}>
                    {tooFew(blocked[1], reach)}
                  </p>
                )}
                {otherColumns && (
                  <Input
                    label="Columns"
                    hideLabel
                    className={UNDER_CHOICES}
                    type="number"
                    min={CANVAS.minColumns}
                    max={CANVAS.maxColumns}
                    value={columns}
                    onChange={(e) => {
                      setColumns(e.target.value);
                    }}
                    {...(errors.columns === undefined ? {} : { error: errors.columns })}
                  />
                )}
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <div className={ROW}>
                <span className={ROW_LABEL}>Row height</span>
                <Choices
                  legend="Row height"
                  choices={ROW_CHOICES}
                  value={cellHeight}
                  onValue={(value) => {
                    setOtherRows(false);
                    setCellHeight(value);
                  }}
                  other={otherRows}
                  onOther={() => {
                    setOtherRows(true);
                  }}
                />
              </div>
              {otherRows && (
                <Input
                  label="Row height (px)"
                  hideLabel
                  className={UNDER_CHOICES}
                  type="number"
                  min={CANVAS.minCellHeight}
                  max={CANVAS.maxCellHeight}
                  value={cellHeight}
                  onChange={(e) => {
                    setCellHeight(e.target.value);
                  }}
                  {...(errors.cellHeight === undefined ? {} : { error: errors.cellHeight })}
                />
              )}
            </div>
            {errors.columns === undefined && errors.cellHeight === undefined && (
              <>
                <GridDrawing
                  columns={kind === 'dashboard' ? Number(columns) : 12}
                  cellHeight={Number(cellHeight)}
                />
                <p className="text-xs text-muted">
                  Each dot is a corner of the grid. The white block is a pane 4 columns wide and 3
                  rows tall. Panes keep their size in columns and rows, so more columns makes each
                  one narrower.
                </p>
              </>
            )}
          </fieldset>
          {/* A board has no extended views (FR-23.5). */}
          {current.extendedOpens !== undefined && kind === 'dashboard' && (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-2 text-[13px] font-bold">Extended views</legend>
              <div className={ROW}>
                <span className={ROW_LABEL}>Open</span>
                <div
                  role="group"
                  aria-label="How extended views open"
                  className="grid grid-cols-1 gap-0.5 rounded-[24px] bg-surface-muted p-1 sm:flex sm:flex-1 sm:rounded-pill"
                >
                  {OPENS_CHOICES.map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={opens === value}
                      onClick={() => {
                        setOpens(value);
                      }}
                      className={cx(
                        CHOICE,
                        opens === value ? 'bg-text text-on-dark' : 'text-text hover:bg-border',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <p className={cx('text-xs text-muted', UNDER_CHOICES)}>
                {OPENS_CHOICES.find(([value]) => value === opens)?.[2]}
              </p>
            </fieldset>
          )}
          {error !== undefined && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <DialogBar>
            <button
              type="button"
              className={cx(QUIET_ACTION, 'text-danger')}
              onClick={() => {
                setConfirmDelete(true);
              }}
            >
              <Icon name="trash" size={16} />
              Delete canvas…
            </button>
            <span className="flex-1" />
            {/* Less padding on a phone, so the three stay on one line. */}
            <Button
              className="max-sm:px-4"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              className="ml-1 max-sm:px-4"
              disabled={!valid}
              loading={saving}
            >
              Save
            </Button>
          </DialogBar>
        </form>
      </Dialog>
      <Dialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${canvasName}?`}
        ruled
        description="The canvas and the panes placed on it are removed. Your panes stay in My panes."
        footer={
          <>
            <Button
              onClick={() => {
                setConfirmDelete(false);
              }}
            >
              Cancel
            </Button>
            <Button variant="danger" loading={deleting} onClick={onDelete}>
              Delete canvas
            </Button>
          </>
        }
      />
    </>
  );
}
