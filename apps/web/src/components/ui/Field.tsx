// Label, hint and error wiring shared by Input, Textarea and Select: every control has a label
// (UI-BASIC §1); the hint and error are linked with aria-describedby.
import { type ReactNode, useId } from 'react';

import { cx } from './cx.ts';

export interface FieldProps {
  label: string;
  /** Keep the label for screen readers only. */
  hideLabel?: boolean | undefined;
  hint?: ReactNode;
  error?: ReactNode;
  id?: string | undefined;
  className?: string | undefined;
}

export interface FieldIds {
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
}

export function Field({
  label,
  hideLabel,
  hint,
  error,
  id,
  className,
  children,
}: FieldProps & { children: (ids: FieldIds) => ReactNode }) {
  const generated = useId();
  const controlId = id ?? generated;
  const hintId = hint === undefined ? undefined : `${controlId}-hint`;
  const errorId = error === undefined ? undefined : `${controlId}-error`;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label
        htmlFor={controlId}
        className={cx('text-xs font-semibold text-muted', hideLabel && 'sr-only')}
      >
        {label}
      </label>
      {children({ id: controlId, describedBy, invalid: error !== undefined })}
      {hint !== undefined && (
        <p id={hintId} className="text-xs text-muted">
          {hint}
        </p>
      )}
      {error !== undefined && (
        <p id={errorId} className="text-xs font-semibold text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

const controlBase = cx(
  'w-full rounded-control border-0 px-4 text-sm text-text',
  'placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-60',
  'aria-[invalid=true]:bg-danger-soft aria-[invalid=true]:ring-2 aria-[invalid=true]:ring-danger',
);

export const controlClasses = cx(controlBase, 'bg-surface-muted');

/**
 * A control inside a box that is itself the fields' grey: white, with an edge, so it reads as a
 * place to type (OQ-150). A second background class beside `controlClasses` would not do it:
 * which of two background classes wins is the stylesheet's order, not the class list's.
 */
export const controlOnMutedClasses = cx(
  controlBase,
  'bg-surface shadow-[inset_0_0_0_1.5px_var(--color-border-strong)]',
);
