import type { InputHTMLAttributes, Ref } from 'react';

import { cx } from './cx.ts';
import { controlClasses, controlOnMutedClasses, Field, type FieldProps } from './Field.tsx';

export interface InputProps
  extends FieldProps, Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className'> {
  inputClassName?: string;
  /** The field sits in a grey box: draw it white with an edge, so it can be seen. */
  onMuted?: boolean;
  ref?: Ref<HTMLInputElement>;
}

export function Input({
  label,
  hideLabel,
  hint,
  error,
  id,
  className,
  inputClassName,
  onMuted = false,
  ...rest
}: InputProps) {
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
        <input
          id={f.id}
          aria-describedby={f.describedBy}
          aria-invalid={f.invalid || undefined}
          className={cx(onMuted ? controlOnMutedClasses : controlClasses, 'h-12', inputClassName)}
          {...rest}
        />
      )}
    </Field>
  );
}
