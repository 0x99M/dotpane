'use client';
// A pane's options in Edit mode (FR-05.2; OQ-116 screen 4, put in order in OQ-121;
// `docs/design/app/revamp/PaneOptionsDialog.dc.html`): the pane's picture and name, then a form
// built from the manifest, its keys with a "Add a new key" shortcut, its size and position with
// a − and a + beside each number, and Remove, Open in editor, Share a picture and Done.
import { effectiveProps, type ExtendedOpens, type Manifest } from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { Checkbox } from '../../components/ui/Checkbox.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Dialog, DialogBar, QUIET_ACTION } from '../../components/ui/Dialog.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { PaneLead } from '../../components/ui/PaneThumb.tsx';
import { Select } from '../../components/ui/Select.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { Textarea } from '../../components/ui/Textarea.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { freeName, hostList } from '../secrets/keys.ts';
import type { Rect } from './geometry.ts';
import { type Instance, useInstanceRuntime } from './PaneCard.tsx';
import { fromFieldText, type PropDefinition, toFieldText } from './props-form.ts';

export interface PaneDialogProps {
  instance: Instance;
  /** The Gallery pane it is a copy of, for its picture; a pane the user wrote shows a letter. */
  gallerySlug?: string | null | undefined;
  /** Size and position; hidden where the layout can't be edited (under 768px, FR-03.5). */
  showGeometry: boolean;
  /** Applies a new position/size; returns an error message when it can't be placed there. */
  onGeometry: (rect: Rect) => string | undefined;
  /** New stored props (already valid). */
  onProps: (props: Record<string, unknown>) => void;
  onBind: (slot: string, secretId: string | null) => void;
  onRemove: () => void;
  /** Share a picture of this pane (FR-16.1); left out where there is nothing to picture. */
  onShare?: (() => void) | undefined;
  /**
   * FR-23.3: this pane's own switch for its extended view, shown when its manifest names one.
   * Left out where the canvas has no extended views (a board).
   */
  extended?: { on: boolean; opens: ExtendedOpens; onChange: (on: boolean) => void } | undefined;
  onClose: () => void;
  /** A key that couldn't be set etc., shown at the bottom. */
  error?: string | undefined;
}

// Cells. Each number has a − and a + named for what they do to the pane; none goes under 1.
// The first column and the first row read 1 (OQ-121): the layout stores them from 0, so a place
// is shown one more than it is stored (`SHIFT`) and saved one less than it is typed.
const FIELDS = [
  { key: 'w', label: 'Width', unit: 'columns', less: 'Narrower', more: 'Wider' },
  { key: 'h', label: 'Height', unit: 'rows', less: 'Shorter', more: 'Taller' },
  { key: 'x', label: 'Column', unit: '', less: 'Move left', more: 'Move right' },
  { key: 'y', label: 'Row', unit: '', less: 'Move up', more: 'Move down' },
] as const;
const SHIFT: Record<keyof Rect, number> = { x: 1, y: 1, w: 0, h: 0 };

const KNOB =
  'grid h-9 w-9 shrink-0 place-items-center rounded-pill bg-surface text-text shadow-card hover:bg-border disabled:cursor-not-allowed disabled:opacity-45';

function GeometryFields({
  instance,
  onGeometry,
}: Pick<PaneDialogProps, 'instance' | 'onGeometry'>) {
  const fromInstance = () => ({
    x: String(instance.x + SHIFT.x),
    y: String(instance.y + SHIFT.y),
    w: String(instance.w),
    h: String(instance.h),
  });
  const [text, setText] = useState<Record<keyof Rect, string>>(fromInstance);
  const [error, setError] = useState<string>();
  // A move elsewhere (drag, reload, this form) resets the fields. Done while rendering rather
  // than by remounting, so the focused field keeps focus after Enter (NFR-04).
  const geometry = `${String(instance.x)},${String(instance.y)},${String(instance.w)},${String(instance.h)}`;
  const [synced, setSynced] = useState(geometry);
  if (synced !== geometry) {
    setSynced(geometry);
    setText(fromInstance());
    setError(undefined);
  }

  const ids = useId();
  const commit = (from: Record<keyof Rect, string> = text) => {
    const values = Object.fromEntries(
      Object.entries(from).map(([k, v]) => [k, Number(v) - SHIFT[k as keyof Rect]]),
    ) as Record<keyof Rect, number>;
    if (Object.values(values).some((v) => !Number.isInteger(v))) {
      setError('Use whole numbers.');
      return;
    }
    if (
      values.x === instance.x &&
      values.y === instance.y &&
      values.w === instance.w &&
      values.h === instance.h
    ) {
      setError(undefined);
      return;
    }
    setError(onGeometry(values));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter') commit();
  };
  /** One cell less or more, applied at once. From the pane's own number if the field isn't one. */
  const step = (key: keyof Rect, by: number) => {
    const typed = Number(text[key]);
    const shown = Number.isInteger(typed) ? typed : instance[key] + SHIFT[key];
    const next = { ...text, [key]: String(shown + by) };
    setText(next);
    commit(next);
  };

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-[13px] font-bold">Size and position</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {FIELDS.map(({ key, label, unit, less, more }) => (
          <div
            key={key}
            className="flex h-12 items-center gap-2 rounded-control bg-surface-muted pr-1.5 pl-4"
          >
            <label htmlFor={`${ids}${key}`} className="flex-1 text-sm font-semibold">
              {label}
            </label>
            <button
              type="button"
              aria-label={less}
              title={less}
              disabled={Number(text[key]) <= 1}
              className={KNOB}
              onClick={() => {
                step(key, -1);
              }}
            >
              <Icon name="minus" size={16} />
            </button>
            <span className="flex items-baseline justify-center gap-1">
              <input
                id={`${ids}${key}`}
                type="number"
                inputMode="numeric"
                value={text[key]}
                className={cx(
                  'h-9 rounded-row bg-transparent text-center text-sm font-extrabold tabular-nums [appearance:textfield] hover:bg-surface focus:bg-surface [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
                  unit === '' ? 'w-12' : 'w-9',
                )}
                onChange={(e) => {
                  setText((t) => ({ ...t, [key]: e.target.value }));
                }}
                onBlur={() => {
                  commit();
                }}
                onKeyDown={onKey}
                {...(error === undefined ? {} : { 'aria-invalid': true })}
              />
              {unit !== '' && <span className="text-xs font-semibold text-muted">{unit}</span>}
            </span>
            <button
              type="button"
              aria-label={more}
              title={more}
              className={KNOB}
              onClick={() => {
                step(key, 1);
              }}
            >
              <Icon name="plus" size={16} />
            </button>
          </div>
        ))}
      </div>
      {error !== undefined && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </fieldset>
  );
}

function PropField({
  name,
  def,
  value,
  onValue,
}: {
  name: string;
  def: PropDefinition;
  value: unknown;
  onValue: (value: unknown) => void;
}) {
  const [text, setText] = useState(() => toFieldText(def, value));
  const [error, setError] = useState<string>();
  const change = (next: string) => {
    setText(next);
    const result = fromFieldText(name, def, next);
    if ('error' in result) setError(result.error);
    else {
      setError(undefined);
      onValue(result.value);
    }
  };
  const errorProps = error === undefined ? {} : { error };

  switch (def.type) {
    case 'boolean':
      return (
        <Checkbox
          label={def.label}
          checked={text === 'true'}
          onChange={(e) => {
            change(String(e.target.checked));
          }}
        />
      );
    case 'select':
      return (
        <Select
          label={def.label}
          value={text}
          options={def.options.map((o) => ({ value: o, label: o }))}
          onValueChange={change}
          {...errorProps}
        />
      );
    case 'string[]':
      return (
        <Textarea
          label={def.label}
          hint="One per line"
          value={text}
          onChange={(e) => {
            change(e.target.value);
          }}
          {...errorProps}
        />
      );
    default:
      return (
        <Input
          label={def.label}
          type={def.type === 'number' ? 'number' : 'text'}
          value={text}
          onChange={(e) => {
            change(e.target.value);
          }}
          {...errorProps}
        />
      );
  }
}

export function PropsForm({
  manifest,
  stored,
  onProps,
  legend = 'Settings',
}: {
  manifest: Manifest;
  stored: Readonly<Record<string, unknown>>;
  onProps: (props: Record<string, unknown>) => void;
  legend?: string;
}) {
  const entries = Object.entries(manifest.props);
  if (entries.length === 0) return null;
  const current = effectiveProps(manifest, stored);
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1.5 text-[13px] font-bold">{legend}</legend>
      {entries.map(([name, def]) => (
        <PropField
          key={name}
          name={name}
          def={def}
          value={current[name]}
          onValue={(value) => {
            onProps({ ...effectiveProps(manifest, stored), [name]: value });
          }}
        />
      ))}
    </fieldset>
  );
}

const NEW_KEY = '__new__';

/**
 * A new key for a slot, pasted where it is needed (OQ-116, screen 5): saved to Keys under the
 * slot's name, sent only to the slot's hosts and in a header only, then chosen for the slot.
 */
function PasteKey({
  slot,
  hosts,
  taken,
  onSaved,
  onCancel,
}: {
  slot: string;
  hosts: readonly string[];
  taken: readonly string[];
  onSaved: (secretId: string) => void;
  onCancel: () => void;
}) {
  const client = useQueryClient();
  const [value, setValue] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api.call(endpoints.createSecret, {
        body: { name: freeName(slot, taken), value, allowedHosts: [...hosts], placement: 'header' },
      }),
    onSuccess: async (secret) => {
      setValue('');
      await client.invalidateQueries({ queryKey: ['secrets'] });
      onSaved(secret.id);
    },
    // Never keep a value around after a failed request.
    onError: () => {
      setValue('');
    },
  });
  // It opens under the dropdown, which may be at the foot of a scrolling panel with a button
  // pinned over it: bring the whole form into view, clear of that button.
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' });
    // The dropdown takes the cursor back as it closes; the field takes it after that, so the
    // key can be pasted at once.
    const timer = setTimeout(() => {
      field.current?.focus({ preventScroll: true });
    }, 80);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  return (
    <div
      ref={box}
      className="flex scroll-mb-28 flex-col gap-3 rounded-control bg-surface-muted p-4"
    >
      <Input
        label={`New key for ${slot}`}
        type="password"
        autoComplete="new-password"
        spellCheck={false}
        value={value}
        placeholder="Paste the key here"
        hint={`Kept in Keys and only ever sent to ${hostList(hosts)}.`}
        // A white field with an edge: the box around it is the grey the fields usually are.
        onMuted
        ref={field}
        onChange={(e) => {
          setValue(e.target.value);
        }}
        {...(save.isError ? { error: errorMessage(save.error) } : {})}
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="primary"
          disabled={value === ''}
          loading={save.isPending}
          onClick={() => {
            save.mutate();
          }}
        >
          Save key
        </Button>
        <Button size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function Bindings({
  manifest,
  bindings,
  onBind,
  legend = 'Keys',
}: {
  manifest: Manifest;
  bindings: Readonly<Record<string, string>>;
  onBind: PaneDialogProps['onBind'];
  legend?: string;
}) {
  const secrets = useQuery({
    queryKey: ['secrets'],
    queryFn: () => api.call(endpoints.listSecrets),
  });
  const [pasting, setPasting] = useState<string>();
  const slots = Object.entries(manifest.secrets);
  if (slots.length === 0) return null;
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1.5 text-[13px] font-bold">{legend}</legend>
      {secrets.isPending && <Skeleton className="h-10" />}
      {secrets.isError && (
        <p role="alert" className="text-xs text-danger">
          Couldn&apos;t load your keys.
        </p>
      )}
      {secrets.data !== undefined &&
        slots.map(([slot, def]) => {
          // A slot on the user's own address (`*.atlassian.net`) needs that address typed: Keys.
          const exact = def.hosts.every((h) => !h.includes('*'));
          return (
            <div key={slot} className="flex flex-col gap-1">
              <Select
                label={`${slot}${def.required ? ' (required)' : ''}`}
                hint={`${def.label} · used for ${def.hosts.join(', ')}`}
                value={pasting === slot ? NEW_KEY : (bindings[slot] ?? '')}
                options={[
                  { value: '', label: 'Not connected' },
                  ...secrets.data.map((s) => ({ value: s.id, label: `${s.name} (${s.hint})` })),
                  ...(exact ? [{ value: NEW_KEY, label: 'Paste a new key…', action: true }] : []),
                ]}
                onValueChange={(value) => {
                  if (value === NEW_KEY) {
                    setPasting(slot);
                    return;
                  }
                  setPasting(undefined);
                  onBind(slot, value === '' ? null : value);
                }}
              />
              {pasting === slot && (
                <PasteKey
                  slot={slot}
                  hosts={def.hosts}
                  taken={secrets.data.map((s) => s.name)}
                  onSaved={(id) => {
                    setPasting(undefined);
                    onBind(slot, id);
                  }}
                  onCancel={() => {
                    setPasting(undefined);
                  }}
                />
              )}
              {def.in !== undefined && (
                <PlacementNote
                  where={def.in}
                  secret={secrets.data.find((s) => s.id === bindings[slot])}
                />
              )}
              {!exact && (
                <Link
                  href={`/keys?create=${encodeURIComponent(slot)}`}
                  className="self-start text-xs font-semibold text-text underline decoration-border-strong underline-offset-2 hover:decoration-text"
                >
                  Add a new key
                </Link>
              )}
            </div>
          );
        })}
    </fieldset>
  );
}

/**
 * LR-64 (OQ-114): this slot's pane puts the key in the address or the body, and the connected
 * secret may go in a header only. The proxy refuses until its owner allows it; one click here.
 */
function PlacementNote({
  where,
  secret,
}: {
  where: 'url' | 'body';
  secret: { id: string; name: string; placement: 'header' | 'anywhere' } | undefined;
}) {
  const client = useQueryClient();
  const allow = useMutation({
    mutationFn: (id: string) =>
      api.call(endpoints.updateSecret, { params: { id }, body: { placement: 'anywhere' } }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['secrets'] }),
  });
  if (secret === undefined || secret.placement === 'anywhere') return null;
  return (
    <div
      role="status"
      className="flex flex-col gap-1.5 rounded-control bg-surface-muted p-2.5 text-xs"
    >
      <p>
        This pane sends the key in the {where === 'url' ? 'address' : 'body'} of its requests, and{' '}
        {secret.name} may only go in a header.
      </p>
      <Button
        size="sm"
        className="self-start"
        loading={allow.isPending}
        onClick={() => {
          allow.mutate(secret.id);
        }}
      >
        Allow {secret.name} in the {where === 'url' ? 'address' : 'body'}
      </Button>
    </div>
  );
}

/**
 * LR-64 (OQ-114): a pane someone else wrote (from the Marketplace, a file or an AI agent) only
 * reads from its hosts; here the user lets it change things at one.
 */
function WriteHosts({ paneId, hosts }: { paneId: string; hosts: readonly string[] }) {
  const client = useQueryClient();
  const key = ['write-hosts', paneId];
  const current = useQuery({
    queryKey: key,
    queryFn: () => api.call(endpoints.writeHosts, { params: { id: paneId } }),
  });
  const save = useMutation({
    mutationFn: (next: string[]) =>
      api.call(endpoints.putWriteHosts, { params: { id: paneId }, body: { hosts: next } }),
    onSuccess: (data) => {
      client.setQueryData(key, data);
    },
  });
  if (current.data?.applies !== true || hosts.length === 0) return null;
  const on = new Set(current.data.hosts);
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-[13px] font-bold">Changes</legend>
      <p className="text-xs text-muted">
        Where this pane may change things. Someone else wrote it, so everywhere else it can only
        read.
      </p>
      {hosts.map((host) => (
        <Checkbox
          key={host}
          label={host}
          checked={on.has(host)}
          disabled={save.isPending}
          onChange={(e) => {
            const next = new Set(on);
            if (e.target.checked) next.add(host);
            else next.delete(host);
            save.mutate([...next].sort());
          }}
        />
      ))}
    </fieldset>
  );
}

/** FR-23.2: how an extended view opens on this canvas, said beside the pane's own switch. */
const OPENS_NOTE: Record<ExtendedOpens, string> = {
  hover: 'It opens when the pointer rests on the pane, or from the button in its corner.',
  button: 'It opens from the button in the pane’s corner.',
  off: 'Extended views are switched off for this canvas, in the canvas’s settings.',
};

function ExtendedSwitch({
  cells,
  extended,
}: {
  cells: readonly [number, number];
  extended: NonNullable<PaneDialogProps['extended']>;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-[13px] font-bold">Extended view</legend>
      <Checkbox
        label="Open this pane’s extended view"
        checked={extended.on}
        onChange={(e) => {
          extended.onChange(e.target.checked);
        }}
      />
      <p className="text-xs text-muted">
        {cells[0]} × {cells[1]} cells. {OPENS_NOTE[extended.opens]}
      </p>
    </fieldset>
  );
}

export function PaneDialog({
  instance,
  gallerySlug,
  showGeometry,
  onGeometry,
  onProps,
  onBind,
  onRemove,
  onShare,
  extended,
  onClose,
  error,
}: PaneDialogProps) {
  const runtime = useInstanceRuntime(instance);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const manifest = runtime.data?.manifest;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={instance.paneName}
      description={
        <>
          {typeof gallerySlug === 'string' && 'From the Gallery · '}Changes are saved as you make
          them.
        </>
      }
      size="medium"
      lead={<PaneLead name={instance.paneName} slug={gallerySlug} />}
    >
      {instance.versionNumber !== null && manifest === undefined && <Skeleton className="h-24" />}
      {manifest !== undefined && (
        <>
          <PropsForm
            key={instance.versionNumber}
            manifest={manifest}
            stored={instance.props}
            onProps={onProps}
          />
          <Bindings manifest={manifest} bindings={instance.bindings} onBind={onBind} />
        </>
      )}
      {showGeometry && (
        <GeometryFields key={instance.id} instance={instance} onGeometry={onGeometry} />
      )}
      {extended !== undefined && manifest?.size.extended !== undefined && (
        <ExtendedSwitch cells={manifest.size.extended} extended={extended} />
      )}
      {manifest !== undefined && <WriteHosts paneId={instance.paneId} hosts={manifest.network} />}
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
            setConfirmRemove(true);
          }}
        >
          <Icon name="trash" size={16} />
          Remove from canvas
        </button>
        <span className="flex-1" />
        <Link href={`/panes/${instance.paneId}`} className={QUIET_ACTION}>
          <Icon name="pencil" size={16} />
          Open in editor
        </Link>
        {onShare !== undefined && (
          <button type="button" className={QUIET_ACTION} onClick={onShare}>
            <Icon name="share" size={16} />
            Share a picture
          </button>
        )}
        <Button variant="primary" className="ml-1" onClick={onClose}>
          Done
        </Button>
      </DialogBar>
      <RemovePaneDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        name={instance.paneName}
        onRemove={onRemove}
      />
    </Dialog>
  );
}

/** The question before a pane leaves its canvas: from its options, its tools or the Delete key. */
export function RemovePaneDialog({
  open,
  onOpenChange,
  name,
  onRemove,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  onRemove: () => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Remove ${name}?`}
      ruled
      description="The pane stays in My panes. This copy's settings and stored data are deleted."
      footer={
        <>
          <Button
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              onOpenChange(false);
              onRemove();
            }}
          >
            Remove
          </Button>
        </>
      }
    />
  );
}
