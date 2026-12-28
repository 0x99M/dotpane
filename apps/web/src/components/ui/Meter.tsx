// A labelled meter (ARIA role "meter"): the sidebar's proxy usage and the usage page.
import { cx } from './cx.ts';

export interface MeterProps {
  /** Accessible name and visible caption, e.g. "Proxy calls". */
  label: string;
  value: number;
  max: number;
  /** Visible and announced text, e.g. "42,180 / 100,000 this month". */
  valueText: string;
  /** Only the bar: where the label and the numbers are written large beside it. */
  bare?: boolean;
}

/** Fill tone: warning from 80% of the limit, danger at the limit. */
export function meterTone(value: number, max: number): 'normal' | 'warning' | 'danger' {
  if (max <= 0 || value >= max) return 'danger';
  return value / max >= 0.8 ? 'warning' : 'normal';
}

/** Ink below 80%: lime on white is too faint for a fill that carries the reading. */
const FILL = { normal: 'bg-text', warning: 'bg-warning', danger: 'bg-danger' } as const;

export function Meter({ label, value, max, valueText, bare = false }: MeterProps) {
  const clamped = Math.min(Math.max(value, 0), Math.max(max, 0));
  const percent = max > 0 ? (clamped / max) * 100 : 100;
  return (
    <div className="flex flex-col gap-1">
      {!bare && (
        <div className="flex items-baseline justify-between gap-2 text-xs">
          <span className="font-bold">{label}</span>
          <span className="text-muted">{valueText}</span>
        </div>
      )}
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={clamped}
        aria-valuetext={valueText}
        className={cx('overflow-hidden rounded-pill bg-border', bare ? 'h-3' : 'h-2')}
      >
        <div
          className={cx('h-full rounded-pill', FILL[meterTone(value, max)])}
          style={{ width: `${String(percent)}%` }}
        />
      </div>
    </div>
  );
}
