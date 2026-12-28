'use client';
// A dropdown (OQ-150): a button that shows the choice and opens a list in the app's own look,
// where the browser's own <select> opened a list the app could not style. Built on Radix's
// Select (the `radix-ui` package the dialogs and menus already use): arrow keys, Home and End,
// typing a few letters to jump, Escape, and the combobox and listbox roles screen readers read.
// On a phone it is the same list, not the system's wheel.
import { Fragment } from 'react';
import { Select as S } from 'radix-ui';

import { cx } from './cx.ts';
import { controlClasses, Field, type FieldProps } from './Field.tsx';
import { Icon } from './Icon.tsx';

export interface SelectOption {
  value: string;
  label: string;
  /** A second, quieter line under the label. */
  description?: string | undefined;
  /**
   * Not a value to keep but something to do ("Paste a new key…"): set apart from the choices by
   * a line, with a plus before it.
   */
  action?: boolean | undefined;
}

export interface SelectProps extends FieldProps {
  options: readonly SelectOption[];
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean | undefined;
  /** Shown while `value` is none of the options. */
  placeholder?: string | undefined;
}

// Radix keeps the empty string for "nothing chosen yet"; here '' is an option like any other
// ("Not connected", "Only My panes"), so it travels under another name inside the list.
const EMPTY = '__empty__';
const inside = (value: string) => (value === '' ? EMPTY : value);
const outside = (value: string) => (value === EMPTY ? '' : value);

export function Select({
  label,
  hideLabel,
  hint,
  error,
  id,
  className,
  options,
  value,
  onValueChange,
  disabled,
  placeholder,
}: SelectProps) {
  const known = options.some((o) => o.value === value);
  return (
    <Field
      label={label}
      hideLabel={hideLabel}
      hint={hint}
      error={error}
      id={id}
      className={className}
    >
      {(f) => (
        <S.Root
          // Radix shows the placeholder only for the empty string.
          value={known ? inside(value) : ''}
          onValueChange={(next) => {
            onValueChange(outside(next));
          }}
          {...(disabled === undefined ? {} : { disabled })}
        >
          <S.Trigger
            id={f.id}
            aria-describedby={f.describedBy}
            aria-invalid={f.invalid || undefined}
            // What is chosen, as the value and not its words (for tests and for styling).
            data-value={value}
            className={cx(
              controlClasses,
              'group flex h-12 items-center justify-between gap-3 text-left transition-colors',
              'hover:bg-border data-[placeholder]:text-muted data-[state=open]:bg-border',
            )}
          >
            <span className="min-w-0 truncate">
              <S.Value placeholder={placeholder ?? ''} />
            </span>
            <S.Icon className="shrink-0 text-muted transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none">
              <Icon name="chevronDown" size={18} />
            </S.Icon>
          </S.Trigger>
          <S.Portal>
            <S.Content
              position="popper"
              sideOffset={6}
              // Above a dialog (z-50): a dropdown is often inside one.
              className="dp-select z-[60] max-h-[min(var(--radix-select-content-available-height),22rem)] w-[var(--radix-select-trigger-width)] min-w-56 overflow-hidden rounded-control bg-surface shadow-overlay ring-1 ring-border"
            >
              <S.Viewport className="p-1.5">
                {options.map((o, i) => (
                  <Fragment key={o.value}>
                    {o.action === true && i > 0 && (
                      <S.Separator className="mx-1.5 my-1.5 h-px bg-border" />
                    )}
                    <S.Item
                      value={inside(o.value)}
                      data-value={o.value}
                      className={cx(
                        'relative flex min-h-11 cursor-default items-center gap-2.5 rounded-row py-2 pr-10 pl-3 text-sm outline-none select-none',
                        'data-[highlighted]:bg-surface-muted data-[state=checked]:font-bold',
                        o.action === true && 'font-semibold',
                      )}
                    >
                      {o.action === true && (
                        <span
                          aria-hidden="true"
                          className="grid h-6 w-6 shrink-0 place-items-center rounded-pill bg-accent text-on-accent"
                        >
                          <Icon name="plus" size={14} strokeWidth={2.4} />
                        </span>
                      )}
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">
                          <S.ItemText>{o.label}</S.ItemText>
                        </span>
                        {o.description !== undefined && (
                          <span className="truncate text-xs font-normal text-muted">
                            {o.description}
                          </span>
                        )}
                      </span>
                      <S.ItemIndicator className="absolute right-3 text-text">
                        <Icon name="check" size={16} strokeWidth={2.4} />
                      </S.ItemIndicator>
                    </S.Item>
                  </Fragment>
                ))}
              </S.Viewport>
            </S.Content>
          </S.Portal>
        </S.Root>
      )}
    </Field>
  );
}
