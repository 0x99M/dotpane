// The example panes behind /panes and /panes/<slug> (SITE-P14, SITE-P15). Each one is a real
// pane in src/content/panes/<slug>/: the four files the app stores (TC-RT-033 type-checks the
// JS against dash.d.ts and validates the manifest) plus page.json, the page's own copy.
import { z } from 'astro/zod';

import { DESCRIPTION_MAX, TITLE_MAX } from './site.ts';

/** The site's live demo of each pane (src/components/panes). */
export const DEMOS = [
  'PaneStream',
  'PaneDonut',
  'PaneTable',
  'PaneTerminal',
  'PaneKanban',
  'PaneClock',
  'PaneSynth',
  'PanePixels',
] as const;
export type Demo = (typeof DEMOS)[number];

export const TAGS = { data: 'Data', tools: 'Tools', fun: 'Fun' } as const;
export type Tag = keyof typeof TAGS;

const PageSchema = z.strictObject({
  order: z.number().int().min(1),
  component: z.enum(DEMOS),
  tag: z.enum(['data', 'tools', 'fun']),
  name: z.string().min(1),
  summary: z.string().min(1),
  intro: z.string().min(1),
  description: z.string().min(1).max(DESCRIPTION_MAX),
  refresh: z.string().min(1).nullable(),
  demoNote: z.string().min(1).nullable(),
  steps: z
    .array(z.strictObject({ head: z.string().min(1), text: z.string().min(1) }))
    .min(3)
    .max(4),
  more: z.array(z.string()).length(3),
});

const ManifestFacts = z.looseObject({
  size: z.looseObject({ default: z.tuple([z.number(), z.number()]) }),
  props: z.record(z.string(), z.unknown()).optional(),
  secrets: z.record(z.string(), z.unknown()).optional(),
  network: z.array(z.string()).optional(),
});

/** The four files, in the order the page shows them, under the names the app uses. */
export const FILE_ORDER = ['component.js', 'index.html', 'style.css', 'manifest.json'] as const;

export interface Example {
  slug: string;
  path: string;
  /** The <title> (SITE.md §2, SITE-P15). */
  title: string;
  page: z.infer<typeof PageSchema>;
  files: { name: (typeof FILE_ORDER)[number]; code: string }[];
  facts: { label: string; value: string; code: boolean }[];
}

export type Sources = Record<string, string>;

/** Builds and checks the examples from `files` (path → contents, as import.meta.glob gives). */
export function buildExamples(sources: Sources): Example[] {
  const slugs = [
    ...new Set(Object.keys(sources).map((p) => /\/panes\/([^/]+)\//.exec(p)?.[1] ?? '')),
  ].filter((s) => s !== '');
  const read = (slug: string, file: string): string => {
    const hit = Object.entries(sources).find(([p]) => p.endsWith(`/panes/${slug}/${file}`));
    if (hit === undefined) throw new Error(`example ${slug}: ${file} is missing`);
    return hit[1];
  };
  const examples = slugs.map((slug): Example => {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error(`example slug "${slug}"`);
    const parsed = PageSchema.safeParse(JSON.parse(read(slug, 'page.json')));
    if (!parsed.success)
      throw new Error(`example ${slug}: page.json ${parsed.error.issues[0]?.message ?? ''}`);
    const page = parsed.data;
    const title = `${page.name}: an example pane with code — Dotpane`;
    if (title.length > TITLE_MAX)
      throw new Error(`example ${slug}: title over ${String(TITLE_MAX)}`);
    const manifest = ManifestFacts.parse(JSON.parse(read(slug, 'manifest.json')));
    const [w, h] = manifest.size.default;
    const list = (o: Record<string, unknown> | string[] | undefined) =>
      (Array.isArray(o) ? o : Object.keys(o ?? {})).join(', ');
    const facts = [
      {
        label: 'Size on the grid',
        value: `${String(w)} columns by ${String(h)} rows`,
        code: false,
      },
      ...(page.refresh === null ? [] : [{ label: 'Refreshes', value: page.refresh, code: false }]),
      ...(manifest.network?.length
        ? [{ label: 'Calls', value: list(manifest.network), code: true }]
        : [{ label: 'Calls', value: 'Nothing: it makes no network requests', code: false }]),
      ...(manifest.secrets && Object.keys(manifest.secrets).length > 0
        ? [{ label: 'Keys it needs', value: list(manifest.secrets), code: true }]
        : []),
      ...(manifest.props && Object.keys(manifest.props).length > 0
        ? [{ label: 'Props', value: list(manifest.props), code: true }]
        : []),
    ];
    return {
      slug,
      path: `/panes/${slug}`,
      title,
      page,
      files: FILE_ORDER.map((name) => ({ name, code: read(slug, name).replace(/\s+$/, '') })),
      facts,
    };
  });
  examples.sort((a, b) => a.page.order - b.page.order);
  const known = new Set(examples.map((e) => e.slug));
  for (const e of examples)
    for (const other of e.page.more)
      if (!known.has(other) || other === e.slug)
        throw new Error(`example ${e.slug}: "more" names ${other}`);
  const orders = examples.map((e) => e.page.order);
  if (new Set(orders).size !== orders.length) throw new Error('examples: duplicate order');
  return examples;
}

const SOURCES = import.meta.glob<string>('../content/panes/*/*.{js,html,css,json}', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export const EXAMPLES: Example[] = buildExamples(SOURCES);
