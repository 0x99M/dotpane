// Text for XML element content and attribute values.
export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface SitemapEntry {
  loc: string;
  /** YYYY-MM-DD. */
  lastmod: string;
}

/** A sitemap of `entries` (SITE-05), in the order given. */
export function sitemapXml(entries: readonly SitemapEntry[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map(
      (e) =>
        `  <url><loc>${escapeXml(e.loc)}</loc><lastmod>${escapeXml(e.lastmod)}</lastmod></url>`,
    ),
    '</urlset>',
    '',
  ].join('\n');
}

/** The later of two YYYY-MM-DD days. */
export function laterDay(a: string, b: string): string {
  return a >= b ? a : b;
}
