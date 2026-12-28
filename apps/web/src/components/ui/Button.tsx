import type { ButtonHTMLAttributes, Ref } from 'react';

import { cx } from './cx.ts';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'ink';
export type ButtonSize = 'sm' | 'md';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-accent hover:bg-accent-hover',
  secondary: 'bg-surface-muted text-text hover:bg-border',
  danger: 'bg-danger text-on-danger hover:bg-danger-hover',
  // No colour of its own: inherits ink, or takes text-danger from className.
  ghost: 'bg-transparent hover:bg-surface-muted',
  // The way forward where it deserves a second look (running code that adds to what a pane may
  // reach, OQ-125): as clear as the lime button, without its invitation.
  ink: 'bg-text text-on-dark hover:opacity-90',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'min-h-10 px-4 text-[13px] gap-1.5',
  md: 'min-h-12 px-5.5 text-sm gap-2',
};

/** Shared classes, also used by links that look like buttons. */
export function buttonClasses(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md') {
  return cx(
    'inline-flex shrink-0 items-center justify-center rounded-pill font-bold whitespace-nowrap',
    'transition-colors disabled:cursor-not-allowed disabled:opacity-45',
    VARIANTS[variant],
    SIZES[size],
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Disables the button and marks it busy while an action runs. */
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  type = 'button',
  className,
  disabled,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(buttonClasses(variant, size), className)}
      disabled={disabled === true || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {children}
    </button>
  );
}
