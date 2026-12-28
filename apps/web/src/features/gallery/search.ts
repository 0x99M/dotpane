// Gallery search (FR-13.2): one field that matches names, summaries and tags; a list can also be
// narrowed to given tags or to panes that need no key. Pure, so the views and their tests share
// it.
import type { GalleryEntry } from '@dotpane/shared';

export interface GalleryQuery {
  text: string;
  tags: readonly string[];
  setupOnly: boolean;
}

export const EMPTY_QUERY: GalleryQuery = { text: '', tags: [], setupOnly: false };

/** A pane needs setup when it has a secret slot (props all have defaults). */
export const needsSetup = (entry: GalleryEntry) => Object.keys(entry.manifest.secrets).length > 0;

/** Lower-cased, with a leading "#" dropped, so "#GitHub" and "github" are the same search. */
export const normalise = (text: string) => text.trim().toLowerCase().replace(/^#/u, '');

export function matches(entry: GalleryEntry, query: GalleryQuery): boolean {
  if (!query.tags.every((t) => entry.tags.includes(t))) return false;
  if (query.setupOnly && needsSetup(entry)) return false;
  const text = normalise(query.text);
  if (text === '') return true;
  // "max" also finds the Max panes (FR-13.7).
  const words = [entry.name, entry.summary, ...entry.tags, entry.plan === 'max' ? 'max' : ''];
  return words.join(' ').toLowerCase().includes(text);
}

export const search = (entries: readonly GalleryEntry[], query: GalleryQuery) =>
  entries.filter((e) => matches(e, query));
