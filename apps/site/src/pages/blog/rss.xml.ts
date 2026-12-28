// SITE-P07: RSS 2.0 feed of the published posts, written by hand (no dependency).
import { publishedPosts } from '../../lib/posts.ts';
import { PAGES, canonical } from '../../lib/site.ts';
import { escapeXml } from '../../lib/xml.ts';

export async function GET(): Promise<Response> {
  const posts = await publishedPosts();
  const items = posts.map((p) => {
    const d = p.entry.data;
    const url = canonical(p.path);
    return [
      '    <item>',
      `      <title>${escapeXml(d.heading ?? d.title)}</title>`,
      `      <link>${url}</link>`,
      `      <guid isPermaLink="true">${url}</guid>`,
      `      <description>${escapeXml(d.description)}</description>`,
      `      <pubDate>${d.date.toUTCString()}</pubDate>`,
      '    </item>',
    ].join('\n');
  });
  const newest = posts[0]?.entry.data;
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    '    <title>Dotpane blog</title>',
    `    <link>${canonical('/blog')}</link>`,
    `    <description>${escapeXml(PAGES['/blog'].description)}</description>`,
    '    <language>en</language>',
    `    <atom:link href="${canonical('/blog/rss.xml')}" rel="self" type="application/rss+xml"/>`,
    ...(newest === undefined
      ? []
      : [`    <lastBuildDate>${(newest.updated ?? newest.date).toUTCString()}</lastBuildDate>`]),
    ...items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
  return new Response(body, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
}
