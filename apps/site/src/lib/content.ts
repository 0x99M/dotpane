// Pure helpers for docs pages and posts. Kept free of `astro:content` so they run in unit tests.
import { PAGES, isUnpublished, type FixedPath, type SiteMode } from './site.ts';

export interface Linkable {
  path: string;
  title: string;
  text: string;
}

/** Docs sidebar groups, in reading order. */
export const DOCS_GROUPS = ['Start', 'SDK', 'Reference'] as const;
export type DocsGroup = (typeof DOCS_GROUPS)[number];

export interface DocsItem {
  path: string;
  label: string;
  group: DocsGroup;
  order: number;
  code: boolean;
}

/** The written docs pages in reading order: by group, then by `order`, then by label. */
export function orderDocs<T extends DocsItem>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) =>
      DOCS_GROUPS.indexOf(a.group) - DOCS_GROUPS.indexOf(b.group) ||
      a.order - b.order ||
      a.label.localeCompare(b.label),
  );
}

/** Sidebar groups with at least one written page (SITE-13: nothing unwritten is listed). */
export function groupDocs<T extends DocsItem>(
  items: readonly T[],
): { title: DocsGroup; pages: T[] }[] {
  const ordered = orderDocs(items);
  return DOCS_GROUPS.map((title) => ({
    title,
    pages: ordered.filter((p) => p.group === title),
  })).filter((g) => g.pages.length > 0);
}

/** The pages before and after `path` in reading order. */
export function neighbours<T extends DocsItem>(
  items: readonly T[],
  path: string,
): { previous: T | undefined; next: T | undefined } {
  const ordered = orderDocs(items);
  const at = ordered.findIndex((p) => p.path === path);
  if (at === -1) throw new Error(`not a docs page: ${path}`);
  return { previous: ordered[at - 1], next: ordered[at + 1] };
}

/**
 * Resolve a page's "Keep reading" addresses against what is published (SITE-11). An address
 * that names no published page fails the build. In coming-soon mode the pages held back until
 * the app opens (/panes, /changelog) are left out, so nothing links to them (SITE-08).
 */
export function resolveRelated(
  from: string,
  related: readonly string[],
  published: readonly Linkable[],
  mode: SiteMode = 'live',
): Linkable[] {
  const fixed: Linkable[] = (Object.keys(PAGES) as FixedPath[])
    .filter((p) => p !== '/404')
    .map((p) => ({ path: p, title: PAGES[p].title, text: PAGES[p].description }));
  const byPath = new Map([...fixed, ...published].map((l) => [l.path, l]));
  const shown = mode === 'live' ? related : related.filter((p) => !isUnpublished(p));
  return shown.map((path) => {
    const hit = byPath.get(path);
    if (hit === undefined)
      throw new Error(`${from}: "Keep reading" names ${path}, which is not a published page`);
    if (path === from) throw new Error(`${from}: "Keep reading" links to the page itself`);
    return hit;
  });
}

/** Minutes to read Markdown at 220 words a minute, at least 1. Code and markup count as words. */
export function readingMinutes(markdown: string): number {
  const words = markdown
    .replace(/<[^>]+>/g, ' ')
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return Math.max(1, Math.round(words / 220));
}

/**
 * SITE-08 for Markdown: in coming-soon mode, each link to a page held back until the app opens
 * (/panes, /panes/*, /changelog) becomes its plain text. In live mode the HTML is unchanged.
 * Applied to rendered Markdown by FocusableBlocks and DocsBody.
 */
export function unlinkUnpublished(html: string, mode: SiteMode): string {
  if (mode === 'live') return html;
  return html.replace(
    /<a\s[^>]*?\bhref="(\/[^"?#]*)[^"]*"[^>]*>([\s\S]*?)<\/a>/gu,
    (whole, path: string, text: string) => (isUnpublished(path) ? text : whole),
  );
}
