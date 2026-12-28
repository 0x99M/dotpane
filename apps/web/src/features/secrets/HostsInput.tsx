'use client';
// Where a key may be sent, as chips (UI-BASIC §3.5, FR-08.5): type a hostname and press Enter or comma.
// Each is checked with the same rule the api uses (exact host, no wildcard, no IP).
import { ExactHostSchema } from '@dotpane/shared';
import { type KeyboardEvent, useId, useState } from 'react';

import { Badge } from '../../components/ui/Badge.tsx';
import { IconButton } from '../../components/ui/IconButton.tsx';
import { controlClasses } from '../../components/ui/Field.tsx';

/** Why `host` can't be added, or undefined. */
export function hostError(host: string, hosts: readonly string[], max: number): string | undefined {
  if (hosts.includes(host)) return `${host} is already in the list.`;
  if (hosts.length >= max) return `At most ${String(max)} hosts.`;
  const parsed = ExactHostSchema.safeParse(host);
  return parsed.success ? undefined : (parsed.error.issues[0]?.message ?? 'Not a valid hostname.');
}

export interface HostsInputProps {
  hosts: readonly string[];
  onChange: (hosts: string[]) => void;
  max: number;
  error?: string | undefined;
  /** In place of the general hint, e.g. what the user's own address looks like. */
  hint?: string | undefined;
}

export function HostsInput({ hosts, onChange, max, error, hint }: HostsInputProps) {
  const id = useId();
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string>();

  const add = () => {
    const host = text.trim().toLowerCase();
    if (host === '') return;
    const why = hostError(host, hosts, max);
    setProblem(why);
    if (why !== undefined) return;
    onChange([...hosts, host]);
    setText('');
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add();
    } else if (e.key === 'Backspace' && text === '' && hosts.length > 0) {
      onChange(hosts.slice(0, -1));
    }
  };
  const message = problem ?? error;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-semibold text-muted">
        Where it may be sent
      </label>
      {hosts.length > 0 && (
        <ul aria-label="Where it may be sent" className="flex flex-wrap gap-1">
          {hosts.map((host) => (
            <li key={host} className="flex items-center gap-0.5">
              <Badge>{host}</Badge>
              <IconButton
                label={`Remove ${host}`}
                icon="close"
                size="sm"
                onClick={() => {
                  onChange(hosts.filter((h) => h !== host));
                }}
              />
            </li>
          ))}
        </ul>
      )}
      <input
        id={id}
        value={text}
        placeholder="api.github.com"
        aria-describedby={`${id}-hint${message === undefined ? '' : ` ${id}-error`}`}
        aria-invalid={message !== undefined || undefined}
        className={`${controlClasses} h-12`}
        onChange={(e) => {
          setText(e.target.value);
          setProblem(undefined);
        }}
        onKeyDown={onKey}
        onBlur={add}
      />
      <p id={`${id}-hint`} className="text-xs text-muted">
        {hint ??
          `The service’s address, like api.github.com: up to ${String(max)}. Press Enter after each.`}
      </p>
      {message !== undefined && (
        <p id={`${id}-error`} role="alert" className="text-xs font-semibold text-danger">
          {message}
        </p>
      )}
    </div>
  );
}
