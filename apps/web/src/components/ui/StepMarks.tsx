import { cx } from './cx.ts';

/** "Step 1 of 2", as two marks beside the words. */
export function StepMarks({ step }: { step: 1 | 2 }) {
  return (
    <span aria-hidden="true" className="inline-flex items-center gap-1 align-middle">
      {([1, 2] as const).map((n) => (
        <span
          key={n}
          className={cx(
            'h-2 rounded-pill',
            n === step ? 'w-[22px] bg-text' : 'w-2 bg-border-strong',
          )}
        />
      ))}
    </span>
  );
}
