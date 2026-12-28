import type { Ref, TextareaHTMLAttributes } from 'react';

import { cx } from './cx.ts';
import { controlClasses, Field, type FieldProps } from './Field.tsx';

export interface TextareaProps
  extends FieldProps, Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id' | 'className'> {
  ref?: Ref<HTMLTextAreaElement>;
}

export function Textarea({ label, hideLabel, hint, error, id, className, ...rest }: TextareaProps) {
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
        <textarea
          id={f.id}
          aria-describedby={f.describedBy}
          aria-invalid={f.invalid || undefined}
          className={cx(controlClasses, 'min-h-24 py-3')}
          {...rest}
        />
      )}
    </Field>
  );
}
