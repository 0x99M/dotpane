// Docs pages and blog posts are Markdown with front matter (docs/SITE.md §5). The schema holds
// the limits in SITE-03; `src/lib/content.ts` checks the "Keep reading" links (SITE-11).
import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

import { DESCRIPTION_MAX, TITLE_MAX } from './lib/site.ts';

const common = {
  /** The <title>, exactly (SITE-03). */
  title: z.string().min(1).max(TITLE_MAX),
  description: z.string().min(1).max(DESCRIPTION_MAX),
  /** Published, shown on the page (SITE-11). */
  date: z.coerce.date(),
  /** Set only when the visible text changes; becomes the sitemap's lastmod (SITE-05). */
  updated: z.coerce.date().optional(),
  /** Site addresses this page links to under "Keep reading", e.g. "/docs/dash-fetch". */
  related: z.array(z.string().startsWith('/')).default([]),
};

const docs = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/docs' }),
  schema: z.object({
    ...common,
    /** The h1 and the sidebar label. */
    heading: z.string().min(1),
    /** Sidebar group, in this order: Start, SDK, Reference. */
    group: z.enum(['Start', 'SDK', 'Reference']),
    /** Position inside the group. */
    order: z.number().int(),
    /** The heading is an API name: set in the monospace face. */
    code: z.boolean().default(false),
  }),
});

const blog = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/blog' }),
  schema: z.object({
    ...common,
    /** The h1, when it differs from the title tag. */
    heading: z.string().min(1).optional(),
    /** The line under the title on /blog. */
    summary: z.string().min(1),
    tag: z.enum(['Guide', 'Build', 'Engineering']),
  }),
});

export const collections = { docs, blog };
