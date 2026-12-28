'use client';
// "Whose keys do the panes use?" (FR-20.3), for a share with people and for a read-only link.
import type { ShareKeys } from '@dotpane/shared';
import { useId } from 'react';

import { cx } from '../../components/ui/cx.ts';

export interface KeysOption {
  value: ShareKeys;
  label: string;
  hint: string;
}

/** What each choice means for people (signed in) and for a link (anyone with it). */
export const KEYS_OPTIONS: Record<'people' | 'link', readonly KeysOption[]> = {
  people: [
    {
      value: 'owner',
      label: 'Mine',
      hint: 'They see what your panes load. Their panes only repeat calls your panes made in the last week, and those count toward your calls.',
    },
    {
      value: 'viewer',
      label: 'Each person’s own',
      hint: 'They add their own keys, and their own plan’s limits apply. Panes can only read, so nothing changes in their accounts.',
    },
  ],
  link: [
    {
      value: 'owner',
      label: 'Mine · no sign-in',
      hint: 'Anyone with the link sees what your panes load, without signing in. Calls count toward yours.',
    },
    {
      value: 'viewer',
      label: 'Each viewer’s own · they sign in',
      hint: 'Viewers sign in (any plan) and add their own keys; their plan’s limits apply.',
    },
  ],
};

export function KeysChoice({
  kind,
  value,
  disabled = false,
  onChange,
}: {
  kind: 'people' | 'link';
  value: ShareKeys;
  disabled?: boolean;
  onChange: (next: ShareKeys) => void;
}) {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-2 text-[13px] font-bold">Whose keys do the panes use?</legend>
      {KEYS_OPTIONS[kind].map((option) => (
        <label
          key={option.value}
          className={cx(
            'flex cursor-pointer items-start gap-3 rounded-control border p-3',
            value === option.value ? 'border-text bg-surface-muted' : 'border-border',
          )}
        >
          <input
            type="radio"
            name={name}
            className="mt-1 h-4 w-4 accent-text"
            checked={value === option.value}
            onChange={() => {
              onChange(option.value);
            }}
          />
          <span className="flex flex-col gap-0.5">
            <span className="text-sm font-bold">{option.label}</span>
            <span className="text-xs text-muted">{option.hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** A plausible address; the api checks it properly. */
export const looksLikeEmail = (text: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(text.trim());
