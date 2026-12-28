import type { ReactNode } from 'react';

import { cx } from './cx.ts';

export interface CardProps {
  title?: string;
  /** Buttons shown next to the title. */
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}

export function Card({ title, actions, className, children }: CardProps) {
  return (
    <section
      className={cx('flex flex-col gap-3 rounded-card bg-surface p-5 shadow-card', className)}
    >
      {(title !== undefined || actions !== undefined) && (
        <div className="flex items-center justify-between gap-3">
          {title !== undefined && <h2 className="text-[15px] font-bold">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
