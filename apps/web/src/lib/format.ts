// Display formats shared by the list screens (fixed en-US so screens and tests agree).
const numbers = new Intl.NumberFormat('en-US');
const dates = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });

/** 42180 → "42,180". */
export const formatNumber = (n: number): string => numbers.format(n);

/** An ISO timestamp as "Nov 8, 2026, 10:00 AM" (local time). */
export const formatDateTime = (iso: string): string => dates.format(new Date(iso));

/** "1,240 / 10,000, once": Free's calls with a key, which don't start again (OQ-136). */
export const onceText = (calls: number, limit: number): string =>
  `${formatNumber(calls)} / ${formatNumber(limit)}, once`;

/** "42,180 / 100,000 this month" (UI-BASIC §2). */
export const usageText = (calls: number, limit: number): string =>
  `${formatNumber(calls)} / ${formatNumber(limit)} this month`;

const days = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });

/** An ISO timestamp as "Nov 8, 2026" (local date). */
export const formatDate = (iso: string): string => days.format(new Date(iso));

const clock = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' });

/**
 * When, the way a person says it: "Today, 8:01 AM", "Yesterday", then the date. For "last
 * edited" in a list, where today's changes are the ones looked for.
 */
export function dayAndTime(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((start(now) - start(at)) / 86_400_000);
  if (days === 0) return `Today, ${clock.format(at)}`;
  if (days === 1) return 'Yesterday';
  return formatDate(iso);
}

/**
 * How long ago, in words: "a minute ago", "5 minutes ago", "3 hours ago", "yesterday", "4 days
 * ago", then the date. For "last used" and "added", where the exact minute doesn't matter.
 */
export function timeAgo(iso: string, now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes === 1) return 'a minute ago';
  if (minutes < 60) return `${String(minutes)} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours === 1) return 'an hour ago';
  if (hours < 24) return `${String(hours)} hours ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 30) return `${String(days)} days ago`;
  return `on ${formatDate(iso)}`;
}
