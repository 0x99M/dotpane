// The editor's console panel (FR-04.5): pane logs, uncaught errors and proxy call summaries.
import type { FetchEntry, LogEntry } from '@dotpane/frame-host';

export type ConsoleKind = 'log' | 'error' | 'network';
export type ConsoleFilter = 'all' | ConsoleKind;

export interface ConsoleLine {
  id: number;
  kind: ConsoleKind;
  /** Level for logs: log/warn/error. */
  level?: LogEntry['level'];
  text: string;
  at: number;
}

/** Keeps the panel bounded: the newest lines win. */
export const MAX_CONSOLE_LINES = 500;

/** `dash.log` arguments as text: strings as they are, everything else as JSON. */
export function formatLog(entry: LogEntry): string {
  return entry.args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
}

/** The host of a URL as the pane wrote it; the raw text when it doesn't parse. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** "GET api.github.com 200 · 123 ms · cache", or the error code instead of the status. */
export function formatFetch(entry: FetchEntry): string {
  const outcome = entry.code ?? (entry.status === undefined ? '—' : String(entry.status));
  const cache = entry.fromCache === true ? ' · cache' : '';
  return `${entry.method} ${hostOf(entry.url)} ${outcome} · ${String(Math.round(entry.durationMs))} ms${cache}`;
}

export function visibleLines(lines: readonly ConsoleLine[], filter: ConsoleFilter): ConsoleLine[] {
  return filter === 'all' ? [...lines] : lines.filter((l) => l.kind === filter);
}

/** Appends, dropping the oldest beyond the limit. */
export function appendLine(lines: readonly ConsoleLine[], line: ConsoleLine): ConsoleLine[] {
  const next = [...lines, line];
  return next.length > MAX_CONSOLE_LINES ? next.slice(next.length - MAX_CONSOLE_LINES) : next;
}
