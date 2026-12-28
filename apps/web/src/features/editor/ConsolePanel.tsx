'use client';
// The console (FR-04.5; OQ-116, screen 11): a bar under the code that counts problems, errors
// and network calls and opens on demand, so nothing pushes the code down. Open, it lists what
// stops a version from being saved (FR-04.6), then logs, errors and proxy summaries from the
// preview. On a phone it is a tab of its own and always open (`fill`).
import type { ValidationIssue } from '@dotpane/shared';

import { cx } from '../../components/ui/cx.ts';
import { Icon } from '../../components/ui/Icon.tsx';
import { type ConsoleKind, type ConsoleLine, visibleLines } from './console.ts';
import { formatIssue } from './issues.ts';

export type ConsoleView = 'all' | 'problems' | ConsoleKind;

const TONE: Record<ConsoleLine['kind'], string> = {
  log: 'text-text',
  error: 'text-danger',
  network: 'text-muted',
};

const COUNT =
  'flex h-8 items-center gap-1.5 rounded-pill px-2.5 text-xs font-bold whitespace-nowrap';

export interface ConsolePanelProps {
  lines: readonly ConsoleLine[];
  /** What stops Save version, each a place in a file. */
  issues: readonly ValidationIssue[];
  onReveal: (issue: ValidationIssue) => void;
  onClear: () => void;
  open: boolean;
  view: ConsoleView;
  /** Opens (on a view) or closes the console. */
  onShow: (open: boolean, view?: ConsoleView) => void;
  /** A phone's Console tab: always open, as tall as the screen allows. */
  fill?: boolean;
}

export function ConsolePanel({
  lines,
  issues,
  onReveal,
  onClear,
  open,
  view,
  onShow,
  fill = false,
}: ConsolePanelProps) {
  const shownOpen = open || fill;
  const count = (kind: ConsoleKind) => lines.filter((l) => l.kind === kind).length;
  const counts: [ConsoleView, string, number, boolean][] = [
    ['problems', 'Problems', issues.length, issues.length > 0],
    ['error', 'Errors', count('error'), count('error') > 0],
    ['network', 'Network', count('network'), false],
    ['log', 'Logs', count('log'), false],
  ];
  const shown = view === 'problems' ? [] : visibleLines(lines, view === 'all' ? 'all' : view);
  const problems = view === 'all' || view === 'problems' ? issues : [];
  return (
    <section
      aria-label="Console"
      className={cx('flex min-h-0 flex-col bg-surface', fill && 'flex-1')}
    >
      <div className="flex min-h-12 shrink-0 items-center gap-1 overflow-x-auto px-3">
        <span className="pr-1 pl-1.5 text-[13px] font-bold">Console</span>
        <div role="group" aria-label="Show" className="flex items-center gap-1">
          {shownOpen && (
            <button
              type="button"
              aria-pressed={view === 'all'}
              className={cx(
                COUNT,
                view === 'all' ? 'bg-text text-on-dark' : 'text-muted hover:bg-surface-muted',
              )}
              onClick={() => {
                onShow(true, 'all');
              }}
            >
              All
            </button>
          )}
          {counts.map(([value, label, n, alarm]) => {
            const on = shownOpen && view === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={on}
                aria-label={`${label}: ${String(n)}`}
                className={cx(
                  COUNT,
                  on
                    ? 'bg-text text-on-dark'
                    : alarm
                      ? 'bg-danger-soft text-danger'
                      : 'text-muted hover:bg-surface-muted',
                )}
                onClick={() => {
                  onShow(true, value);
                }}
              >
                {label}
                <span className={cx(!on && !alarm && 'text-text')}>{n}</span>
              </button>
            );
          })}
        </div>
        <span className="flex-1" />
        {shownOpen && (
          <button
            type="button"
            disabled={lines.length === 0}
            className={cx(COUNT, 'text-muted hover:bg-surface-muted disabled:opacity-45')}
            onClick={onClear}
          >
            Clear
          </button>
        )}
        {!fill && (
          <button
            type="button"
            aria-label={open ? 'Close the console' : 'Open the console'}
            aria-expanded={open}
            aria-controls="console-lines"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-pill text-muted hover:bg-surface-muted"
            onClick={() => {
              onShow(!open);
            }}
          >
            <span className={cx('transition-transform', !open && 'rotate-180')}>
              <Icon name="chevronDown" />
            </span>
          </button>
        )}
      </div>
      {shownOpen && (
        <div
          id="console-lines"
          className={cx(
            'overflow-y-auto border-t border-border px-4 py-2 font-mono text-xs',
            fill ? 'min-h-0 flex-1' : 'h-48',
          )}
        >
          {problems.length > 0 && (
            <section aria-label="Problems" role="alert" className="mb-2 font-sans">
              <p className="text-[13px] font-semibold text-danger">
                Fix{' '}
                {problems.length === 1
                  ? 'this problem'
                  : `these ${String(problems.length)} problems`}{' '}
                to save a version:
              </p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {problems.map((issue, i) => (
                  <li key={`${issue.file}:${issue.path}:${String(i)}`}>
                    <button
                      type="button"
                      className="text-left font-mono text-xs hover:underline"
                      onClick={() => {
                        onReveal(issue);
                      }}
                    >
                      {formatIssue(issue)}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {view === 'problems' && problems.length === 0 && (
            <p className="py-1 text-muted">No problems. Save version checks the manifest.</p>
          )}
          {view !== 'problems' && (
            <ol aria-live="polite" aria-label="Console lines">
              {shown.length === 0 && <li className="py-1 text-muted">Nothing yet.</li>}
              {shown.map((line) => (
                <li
                  key={line.id}
                  className={cx('py-0.5 break-words whitespace-pre-wrap', TONE[line.kind])}
                >
                  <span className="sr-only">{line.kind}: </span>
                  {line.text}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
