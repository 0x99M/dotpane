// The Gallery's panes (FR-13): ready-made panes written by Dotpane. Each lives in
// panes/<slug>/ as the four files the app stores for a pane, plus gallery.json with what the
// Gallery shows about it. They are read once, when the api starts; a malformed gallery.json
// stops the start rather than serving half a gallery.
import { readdirSync, readFileSync } from 'node:fs';
import * as z from 'zod';

/** Tags are lower-case words or hyphenated words, as the search field matches them. */
export const TagSchema = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/u)
  .max(24);

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/u;

export const GalleryMetaSchema = z.strictObject({
  order: z.int().min(1),
  /**
   * Who may add it (OQ-88): "pro" panes are for every user, "max" panes are extended versions
   * that only Max users can add. A Max pane names the pane it extends.
   */
  plan: z.enum(['pro', 'max']).default('pro'),
  extends: z.string().regex(SLUG).max(64).optional(),
  summary: z.string().min(1).max(120),
  /**
   * What to know about the service the pane uses before relying on it (OQ-98): a plan of its own
   * that the API needs, a limit of its own, terms that apply, or a date it stops. Shown on the
   * pane's page and in "Use this pane".
   */
  note: z.string().min(1).max(240).optional(),
  /**
   * LR-89: a teaching example that calls a made-up address (api.example.com). The site shows it
   * with its code to adapt; the app's Gallery leaves it out, since it can't work as it stands.
   */
  example: z.literal(true).optional(),
  tags: z.array(TagSchema).min(1).max(8),
  /** How often it calls out, for people (e.g. "Every 5 minutes"); null if it never does. */
  refresh: z.string().min(1).max(40).nullable(),
  steps: z
    .array(z.strictObject({ head: z.string().min(1).max(20), text: z.string().min(1).max(240) }))
    .min(1)
    .max(6),
});

export type GalleryMeta = z.infer<typeof GalleryMetaSchema>;

export interface GalleryPane extends GalleryMeta {
  slug: string;
  /** The pane's own files, as the editor stores them; `manifest` is the JSON text. */
  files: { html: string; css: string; js: string; manifest: string };
}

/** A pane without its code: what the api keeps in memory (the code is read when it is used). */
export interface GalleryIndexEntry extends GalleryMeta {
  slug: string;
  /** manifest.json as text. */
  manifest: string;
}

/** Reads every pane under `root` (a directory URL ending in "/"), sorted by `order`. */
export function loadGallery(root: URL): GalleryPane[] {
  return loadIndex(root).map(({ manifest, ...entry }) => ({
    ...entry,
    files: { ...readGalleryCode(entry.slug, root), manifest },
  }));
}

/** Like loadGallery, without the html, css and js. */
export function loadIndex(root: URL): GalleryIndexEntry[] {
  const panes = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const slug = entry.name;
      if (!SLUG.test(slug)) throw new Error(`gallery: "${slug}" is not a valid slug`);
      const dir = new URL(`${slug}/`, root);
      const read = (file: string) => readFileSync(new URL(file, dir), 'utf8');
      const meta = GalleryMetaSchema.safeParse(JSON.parse(read('gallery.json')));
      if (!meta.success)
        throw new Error(`gallery: ${slug}/gallery.json: ${z.prettifyError(meta.error)}`);
      return { slug, ...meta.data, manifest: read('manifest.json') };
    });
  return panes.sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));
}

/** A pane's html, css and js, read from disk. `slug` must be one the index returned. */
export function readGalleryCode(
  slug: string,
  root: URL = GALLERY_ROOT,
): { html: string; css: string; js: string } {
  if (!SLUG.test(slug)) throw new Error(`gallery: "${slug}" is not a valid slug`);
  const dir = new URL(`${slug}/`, root);
  const read = (file: string) => readFileSync(new URL(file, dir), 'utf8');
  return { html: read('index.html'), css: read('style.css'), js: read('component.js') };
}

/** The panes shipped with this build: `panes/` next to `src/` (and next to `dist/`). */
export const GALLERY_ROOT = new URL('../panes/', import.meta.url);

let cached: readonly GalleryPane[] | undefined;

/** Every pane with its code (tests and tools). The api uses galleryIndex instead. */
export function gallery(): readonly GalleryPane[] {
  cached ??= Object.freeze(loadGallery(GALLERY_ROOT));
  return cached;
}

export function galleryPane(slug: string): GalleryPane | undefined {
  return gallery().find((p) => p.slug === slug);
}

let index: readonly GalleryIndexEntry[] | undefined;

/** Every pane without its html, css and js, so a running api doesn't hold all the code. */
export function galleryIndex(): readonly GalleryIndexEntry[] {
  index ??= Object.freeze(loadIndex(GALLERY_ROOT));
  return index;
}

export { type KeyService, keyServices, type KeySlot } from './services.ts';

// --- Pane templates for agents (FR-14.7, OQ-102) ----------------------------------------------
// Small, complete panes an AI agent starts from (MCP `list_pane_templates`, `get_pane_template`):
// templates/<id>/ holds the four pane files plus template.json. Checked like the Gallery's panes
// (valid manifest, runs, type-checks), and read once when first asked for.

export const TemplateMetaSchema = z.strictObject({
  order: z.int().min(1),
  name: z.string().min(1).max(40),
  /** When an agent should start from this template. */
  use: z.string().min(1).max(240),
});

export interface PaneTemplate extends z.infer<typeof TemplateMetaSchema> {
  id: string;
  files: { html: string; css: string; js: string; manifest: string };
}

/** Reads every template under `root` (a directory URL ending in "/"), sorted by `order`. */
export function loadTemplates(root: URL): PaneTemplate[] {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const id = entry.name;
      if (!SLUG.test(id)) throw new Error(`templates: "${id}" is not a valid id`);
      const dir = new URL(`${id}/`, root);
      const read = (file: string) => readFileSync(new URL(file, dir), 'utf8');
      const meta = TemplateMetaSchema.safeParse(JSON.parse(read('template.json')));
      if (!meta.success)
        throw new Error(`templates: ${id}/template.json: ${z.prettifyError(meta.error)}`);
      return {
        id,
        ...meta.data,
        files: {
          html: read('index.html'),
          css: read('style.css'),
          js: read('component.js'),
          manifest: read('manifest.json'),
        },
      };
    })
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

/** The templates shipped with this build: `templates/` next to `src/` (and next to `dist/`). */
export const TEMPLATES_ROOT = new URL('../templates/', import.meta.url);

let templates: readonly PaneTemplate[] | undefined;

export function paneTemplates(): readonly PaneTemplate[] {
  templates ??= Object.freeze(loadTemplates(TEMPLATES_ROOT));
  return templates;
}
