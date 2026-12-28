// SITE-05: every published, indexable page. lastmod is the date the page's visible text last
// changed: PAGES `updated` for the fixed pages, front matter `updated ?? date` for docs and
// posts. /blog shows the posts' dates, so its lastmod is never older than the newest post.
import { getCollection } from 'astro:content';

import { RELEASES } from '../data/changelog.ts';
import { GALLERY_ABOUT } from '../data/gallery-about.ts';
import { EXAMPLES } from '../lib/examples.ts';
import { GALLERY, galleryPath } from '../lib/gallery.ts';
import { publishedPosts } from '../lib/posts.ts';
import {
  CLOSED,
  OPENED,
  PAGES,
  SOLD_HERE,
  canonical,
  isUnpublished,
  isoDay,
  type FixedPath,
  type PageMeta,
} from '../lib/site.ts';
import { laterDay, sitemapXml, type SitemapEntry } from '../lib/xml.ts';

export async function GET(): Promise<Response> {
  const posts = await publishedPosts();
  const docs = await getCollection('docs');
  const newestPost = posts.reduce(
    (day, p) => laterDay(day, isoDay(p.entry.data.updated ?? p.entry.data.date)),
    '',
  );

  const fixed: SitemapEntry[] = (Object.keys(PAGES) as FixedPath[]).flatMap((path) => {
    const meta: PageMeta = PAGES[path];
    if (path === '/404' || (!OPENED && isUnpublished(path))) return [];
    // OQ-169: a page that says nothing is sold is noindex.
    if (CLOSED && SOLD_HERE.includes(path)) return [];
    // The changelog changes when a release is added: its lastmod is the newest release.
    const updated = path === '/changelog' ? RELEASES[0]?.date : meta.updated;
    if (updated === undefined) return [];
    const lastmod = path === '/blog' ? laterDay(updated, newestPost) : updated;
    return [{ loc: canonical(path), lastmod }];
  });
  // The example pages change with the gallery: they share its date.
  const examplePages = OPENED
    ? EXAMPLES.map((e) => ({ loc: canonical(e.path), lastmod: PAGES['/panes'].updated }))
    : [];
  // A Gallery pane's page: the day its own text last changed (gallery:sync), or its notes on the
  // service, whichever is later.
  const galleryPages = GALLERY.map((p) => ({
    loc: canonical(galleryPath(p.slug)),
    lastmod: laterDay(p.updated, GALLERY_ABOUT[p.slug]?.updated ?? ''),
  }));
  const docPages = docs
    .map((e) => ({
      loc: canonical(`/docs/${e.id}`),
      lastmod: isoDay(e.data.updated ?? e.data.date),
    }))
    .sort((a, b) => a.loc.localeCompare(b.loc));
  const postPages = posts.map((p) => ({
    loc: canonical(p.path),
    lastmod: isoDay(p.entry.data.updated ?? p.entry.data.date),
  }));

  return new Response(
    sitemapXml([...fixed, ...examplePages, ...galleryPages, ...docPages, ...postPages]),
    {
      headers: { 'Content-Type': 'application/xml; charset=utf-8' },
    },
  );
}
