// The Gallery's topics (OQ-120): a short list chosen by hand, in place of the most used tags.
// The most used tag was "charts", and 97 of its 100 panes were Max versions; "devops" showed as
// "Devops". A topic is still one tag, so a `?tag=` link works as before. Every count here is of
// panes the account can add: a Max pane counts on Max only (FR-13.7).
import type { GalleryEntry } from '@dotpane/shared';

import { formatNumber } from '../../lib/format.ts';
import { titled } from './needs.ts';

/** In the order they show. The first six show at once, the rest after "More topics…". */
export const TOPICS: readonly { tag: string; name: string }[] = [
  { tag: 'productivity', name: 'Productivity' },
  { tag: 'devops', name: 'DevOps' },
  { tag: 'finance', name: 'Finance' },
  { tag: 'games', name: 'Games' },
  { tag: 'science', name: 'Science' },
  { tag: 'home', name: 'Home' },
  { tag: 'developer', name: 'Developer' },
  { tag: 'travel', name: 'Travel' },
  { tag: 'learning', name: 'Learning' },
  { tag: 'reading', name: 'Reading' },
  { tag: 'tasks', name: 'Tasks' },
  { tag: 'calendar', name: 'Calendar' },
  { tag: 'email', name: 'Email' },
  { tag: 'weather', name: 'Weather' },
  { tag: 'sports', name: 'Sports' },
  { tag: 'news', name: 'News' },
  { tag: 'health', name: 'Health' },
  { tag: 'crypto', name: 'Crypto' },
];

/** How many topics show before "More topics…". */
export const FIRST_TOPICS = 6;

/** A tag as a topic reads: the chosen name, or the tag with a capital for any other. */
export const topicName = (tag: string) => TOPICS.find((t) => t.tag === tag)?.name ?? titled(tag);

/** How many of these panes the account can add. */
export const addable = (entries: readonly GalleryEntry[]) =>
  entries.filter((e) => e.available).length;

/** One tag's count, for a topic opened from a link that is not among the chosen ones. */
export const topicCount = (entries: readonly GalleryEntry[], tag: string) => ({
  tag,
  name: topicName(tag),
  count: addable(entries.filter((e) => e.tags.includes(tag))),
});

/** The chosen topics that hold a pane the account can add, in their order, with how many. */
export const topicCounts = (entries: readonly GalleryEntry[]) =>
  TOPICS.map(({ tag }) => topicCount(entries, tag)).filter((t) => t.count > 0);

/** ", and 68 more on Max" after a count, where a list also shows panes the account can't add. */
export const moreOnMax = (count: number) =>
  count === 0 ? '' : `, and ${formatNumber(count)} more on Max`;
