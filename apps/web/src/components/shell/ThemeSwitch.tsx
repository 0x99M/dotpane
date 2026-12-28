'use client';
// Light, Dark, or the device's own setting (OQ-152): three choices, one always chosen. A radio
// group: arrow keys move the choice, as in any set of radio buttons.
import { useRef } from 'react';

import { cx } from '../ui/cx.ts';
import { type ThemeChoice, useThemeChoice } from '../../lib/theme.ts';

const CHOICES: readonly { value: ThemeChoice; short: string; long: string }[] = [
  { value: 'light', short: 'Light', long: 'Light' },
  { value: 'dark', short: 'Dark', long: 'Dark' },
  { value: 'system', short: 'Device', long: 'Match my device' },
];

export function ThemeSwitch({
  /** `full` writes "Match my device" out (Settings); the menu has room for "Device". */
  full = false,
  className,
}: {
  full?: boolean;
  className?: string;
}) {
  const [choice, setChoice] = useThemeChoice();
  const buttons = useRef(new Map<ThemeChoice, HTMLButtonElement>());
  const move = (by: number) => {
    const at = CHOICES.findIndex((c) => c.value === choice);
    const next = CHOICES[(at + by + CHOICES.length) % CHOICES.length];
    if (next === undefined) return;
    setChoice(next.value);
    // The cursor goes with the choice, as in any set of radio buttons.
    buttons.current.get(next.value)?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className={cx('flex gap-1 rounded-pill bg-surface-muted p-1', className)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
          event.preventDefault();
          move(1);
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
          event.preventDefault();
          move(-1);
        }
      }}
    >
      {CHOICES.map((c) => {
        const on = c.value === choice;
        return (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={c.long}
            tabIndex={on ? 0 : -1}
            ref={(element) => {
              if (element === null) buttons.current.delete(c.value);
              else buttons.current.set(c.value, element);
            }}
            onClick={() => {
              setChoice(c.value);
            }}
            className={cx(
              'h-9 flex-1 rounded-pill px-3 text-[13px] whitespace-nowrap transition-colors',
              on ? 'bg-surface font-bold shadow-card' : 'font-semibold text-muted hover:text-text',
            )}
          >
            {full ? c.long : c.short}
          </button>
        );
      })}
    </div>
  );
}
