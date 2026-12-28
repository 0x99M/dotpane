// Published posts, newest first, with what the blog pages, the feed and the sitemap need.
import { getCollection, type CollectionEntry } from 'astro:content';

import { readingMinutes } from './content.ts';

export interface Post {
  entry: CollectionEntry<'blog'>;
  path: string;
  minutes: number;
}

export async function publishedPosts(): Promise<Post[]> {
  const entries = await getCollection('blog');
  return entries
    .map((entry) => ({
      entry,
      path: `/blog/${entry.id}`,
      minutes: readingMinutes(entry.body ?? ''),
    }))
    .sort(
      (a, b) =>
        b.entry.data.date.getTime() - a.entry.data.date.getTime() || a.path.localeCompare(b.path),
    );
}
