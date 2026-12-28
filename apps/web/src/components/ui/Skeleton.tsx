import { cx } from './cx.ts';

/** A grey placeholder block while something loads; hidden from assistive tech. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cx('animate-pulse rounded-control bg-surface-muted', className)}
    />
  );
}
