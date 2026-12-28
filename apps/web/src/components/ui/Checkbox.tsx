import { type InputHTMLAttributes, type Ref, useId } from 'react';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'id'> {
  label: string;
  ref?: Ref<HTMLInputElement>;
}

/** A labelled native checkbox. */
export function Checkbox({ label, className, ...rest }: CheckboxProps) {
  const id = useId();
  return (
    <div className={className ?? 'flex items-center gap-2'}>
      <input id={id} type="checkbox" className="h-4.5 w-4.5 accent-text" {...rest} />
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
    </div>
  );
}
