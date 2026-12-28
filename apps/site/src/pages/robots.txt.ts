// SITE-05: robots.txt names the sitemap and the feed (search engines accept RSS as a sitemap).
import { SITE_URL } from '../lib/site.ts';

export function GET(): Response {
  const body = [
    'User-agent: *',
    'Allow: /',
    '',
    `Sitemap: ${SITE_URL}/sitemap.xml`,
    `Sitemap: ${SITE_URL}/blog/rss.xml`,
    '',
  ].join('\n');
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
