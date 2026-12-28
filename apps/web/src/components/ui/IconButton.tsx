import type { ButtonHTMLAttributes, Ref } from 'react';

import { cx } from './cx.ts';
import { Icon, type IconName } from './Icon.tsx';

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children' | 'aria-label'
> {
  /** Required: the accessible name (UI-BASIC §1, icon buttons have aria-label). */
  label: string;
  icon: IconName;
  /** md is 40px; sm (28px) sits inside a row of chips. */
  size?: 'sm' | 'md';
  ref?: Ref<HTMLButtonElement>;
}

export function IconButton({
  label,
  icon,
  size = 'md',
  type = 'button',
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-pill text-muted',
        size === 'sm' ? 'h-7 w-7' : 'h-10 w-10',
        'hover:bg-surface-muted hover:text-text disabled:cursor-not-allowed disabled:opacity-45',
        className,
      )}
      {...rest}
    >
      <Icon name={icon} />
    </button>
  );
}
