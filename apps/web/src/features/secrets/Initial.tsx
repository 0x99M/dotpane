// A service's tile: its first letter. Decorative; the name is always written beside it.
import { cx } from '../../components/ui/cx.ts';

export function Initial({ name, dark = false }: { name: string; dark?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'grid h-10 w-10 shrink-0 place-items-center rounded-row text-base font-extrabold',
        dark ? 'bg-text text-accent' : 'bg-surface-muted text-text',
      )}
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
