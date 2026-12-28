'use client';
// The fields a key is saved with (FR-08.1/08.2/08.5; OQ-116, screen 14). The value is write-only:
// the field always starts empty (the browser never receives a value, SEC-03) and is a password
// field with a show toggle. Where the key may be sent, its name and whether it may leave a
// header are shown as three plain lines when they are already known, with "Change these" to
// open the fields.
import { DEFAULT_LIMITS, SecretNameSchema } from '@dotpane/shared';
import { type ReactNode, type SubmitEvent, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { DialogBar } from '../../components/ui/Dialog.tsx';
import { Checkbox } from '../../components/ui/Checkbox.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { ApiError, errorMessage } from '../../lib/api/index.ts';
import { HostsInput } from './HostsInput.tsx';
import { hostList } from './keys.ts';

export interface KeyFields {
  name: string;
  value: string;
  hosts: string[];
  placement: 'header' | 'anywhere';
}

type Field = 'name' | 'value' | 'allowedHosts';

/** Field errors from a VALIDATION_FAILED problem, by top-level field. */
function fieldErrors(error: unknown): Partial<Record<Field, string>> {
  if (!(error instanceof ApiError)) return {};
  const out: Partial<Record<Field, string>> = {};
  for (const e of error.problem?.errors ?? []) {
    const field = e.path.split('.')[0];
    if (
      (field === 'name' || field === 'value' || field === 'allowedHosts') &&
      out[field] === undefined
    )
      out[field] = e.message;
  }
  return out;
}

export interface KeyFormProps {
  initial: Omit<KeyFields, 'value'>;
  /** Replacing a key: the name is fixed, and an empty value keeps the one stored. */
  editing?: boolean;
  /** Start with the name, hosts and placement as fields: nothing about them is known yet. */
  open?: boolean;
  /** Above the value field: what to paste. */
  children?: ReactNode;
  hostsHint?: string | undefined;
  submitLabel: string;
  /** "Back" or "Cancel", left of the save button. */
  secondary: ReactNode;
  pending: boolean;
  /** The failed save's error, or null. */
  error: unknown;
  onSubmit: (fields: KeyFields) => void;
}

export function KeyForm({
  initial,
  editing = false,
  open = false,
  children,
  hostsHint,
  submitLabel,
  secondary,
  pending,
  error,
  onSubmit,
}: KeyFormProps) {
  const [name, setName] = useState(initial.name);
  const [value, setValue] = useState('');
  const [show, setShow] = useState(false);
  const [hosts, setHosts] = useState<string[]>(initial.hosts);
  // LR-64: in one header unless the owner allows the address and body (for APIs that need it).
  const [anywhere, setAnywhere] = useState(initial.placement === 'anywhere');
  const [details, setDetails] = useState(open);
  const [localError, setLocalError] = useState<string>();
  // Never keep a value around after a failed request: a new error empties the field.
  const [seen, setSeen] = useState<unknown>(null);
  if (error !== seen) {
    setSeen(error);
    if (error !== null && error !== undefined) setValue('');
  }
  const failed = error !== null && error !== undefined;
  const fields = fieldErrors(error);
  const showDetails = details || fields.name !== undefined || fields.allowedHosts !== undefined;

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!editing && !SecretNameSchema.safeParse(name).success) {
      setDetails(true);
      setLocalError(
        'Use capital letters, digits and _ , starting with a letter (e.g. GITHUB_TOKEN).',
      );
      return;
    }
    if (!editing && value === '') {
      setLocalError('Paste the key.');
      return;
    }
    if (hosts.length === 0) {
      setDetails(true);
      setLocalError('Add at least one place it may be sent.');
      return;
    }
    setLocalError(undefined);
    onSubmit({ name, value, hosts, placement: anywhere ? 'anywhere' : 'header' });
  };

  const general =
    localError ?? (failed && Object.keys(fields).length === 0 ? errorMessage(error) : undefined);

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" autoComplete="off">
      {children}
      <div className="flex items-start gap-2">
        <Input
          label={editing ? 'New key' : 'Paste the key'}
          className="flex-1"
          type={show ? 'text' : 'password'}
          value={value}
          autoComplete="new-password"
          spellCheck={false}
          hint={
            editing
              ? 'Leave empty to keep the one stored.'
              : 'Encrypted on the server. It is never shown again, here or anywhere.'
          }
          onChange={(e) => {
            setValue(e.target.value);
          }}
          {...(fields.value === undefined ? {} : { error: fields.value })}
        />
        <Button
          size="sm"
          className="mt-6"
          aria-pressed={show}
          onClick={() => {
            setShow((s) => !s);
          }}
        >
          {show ? 'Hide' : 'Show'}
        </Button>
      </div>
      {showDetails ? (
        <>
          {!editing && (
            <Input
              label="Name"
              value={name}
              maxLength={64}
              spellCheck={false}
              inputClassName="font-mono"
              hint="Pane code refers to it as {{secrets.NAME}}."
              onChange={(e) => {
                setName(e.target.value.toUpperCase());
              }}
              {...(fields.name === undefined ? {} : { error: fields.name })}
            />
          )}
          <HostsInput
            hosts={hosts}
            onChange={setHosts}
            max={DEFAULT_LIMITS.hostsPerSecret}
            error={fields.allowedHosts}
            hint={hostsHint}
          />
          <Checkbox
            label="It may also go in the address or the body"
            checked={anywhere}
            onChange={(e) => {
              setAnywhere(e.target.checked);
            }}
          />
          <p className="-mt-2 text-xs text-muted">
            Off, a pane can send it in one request header only. Switch it on for a service that
            takes its key in the address or the body; a pane can then also put it there.
          </p>
        </>
      ) : (
        <div className="flex flex-col gap-2 rounded-control bg-surface-muted px-4 py-3 text-sm">
          <dl className="flex flex-col gap-2">
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Sent only to</dt>
              <dd className="text-right font-semibold break-all">{hostList(hosts)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Called</dt>
              <dd className="font-mono text-[13px] font-medium break-all">{name}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted">A pane may put it</dt>
              <dd className="text-right font-semibold">
                {anywhere ? 'In a header, the address or the body' : 'In a header only'}
              </dd>
            </div>
          </dl>
          <button
            type="button"
            className="self-start text-[13px] font-bold underline decoration-border-strong underline-offset-2 hover:decoration-text"
            onClick={() => {
              setDetails(true);
            }}
          >
            Change these
          </button>
        </div>
      )}
      {general !== undefined && (
        <p role="alert" className="text-sm text-danger">
          {general}
        </p>
      )}
      <DialogBar>
        <span className="flex-1" />
        {secondary}
        <Button type="submit" variant="primary" className="ml-1" loading={pending}>
          {submitLabel}
        </Button>
      </DialogBar>
    </form>
  );
}
