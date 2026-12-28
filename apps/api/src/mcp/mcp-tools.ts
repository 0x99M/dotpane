// The MCP tools (FR-14.3, FR-14.4). Each one calls the same service the web app uses, so every
// limit, validation and per-user scope (SEC-11) applies unchanged. What they never do (SEC-22):
// return a secret value or hint, create or change a secret, change where a secret may be sent,
// bind a secret to a pane, read pane storage, or delete anything. A "read" token sees only the
// read-only tools.
import type { Repositories, User } from '@dotpane/db';
import { paneTemplates } from '@dotpane/gallery';
import {
  CreateCanvasRequestSchema,
  GallerySlugSchema,
  JsonValueSchema,
  PANE,
} from '@dotpane/shared';
import * as z from 'zod';

import type { CanvasesService } from '../canvases/canvases.service.ts';
import type { GalleryService } from '../gallery/gallery.service.ts';
import { notFound } from '../http/params.ts';
import type { InstancesService } from '../instances/instances.service.ts';
import type { PanesService } from '../panes/panes.service.ts';
import type { SecretsService } from '../secrets/secrets.service.ts';
import { PANE_GUIDE } from './mcp-guide.ts';

export interface ToolContext {
  user: User;
  appOrigin: string;
  canvases: CanvasesService;
  panes: PanesService;
  instances: InstancesService;
  gallery: GalleryService;
  secrets: SecretsService;
  repos: Repositories;
}

export type ToolScope = 'read' | 'build';

export interface Tool {
  name: string;
  title: string;
  description: string;
  scope: ToolScope;
  input: z.ZodType;
  /** MCP tool annotations: hints for the client, never trusted by Dotpane. */
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: false;
  };
  run(ctx: ToolContext, input: never): Promise<Record<string, unknown>>;
}

const Id = z.uuid();
const PaneName = z.string().trim().min(1).max(PANE.maxNameLength);
const Files = {
  html: z.string().describe('index.html: an HTML fragment'),
  css: z.string().describe('style.css'),
  js: z.string().describe('component.js: module script using the global `dash`'),
  manifest: z.string().describe('manifest.json, as JSON text'),
};
const Props = z
  .record(z.string(), JsonValueSchema)
  .describe('Settings by prop name, checked against the pane manifest');

const READ = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;
const CREATE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;
const REPLACE = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const canvasUrl = (ctx: ToolContext, id: string) => `${ctx.appOrigin}/c/${id}`;
const paneUrl = (ctx: ToolContext, id: string) => `${ctx.appOrigin}/panes/${id}`;

function tool<S extends z.ZodType>(def: {
  name: string;
  title: string;
  description: string;
  scope: ToolScope;
  input: S;
  annotations: Tool['annotations'];
  run: (ctx: ToolContext, input: z.infer<S>) => Promise<Record<string, unknown>>;
}): Tool {
  return def;
}

export const TOOLS: readonly Tool[] = [
  tool({
    name: 'get_pane_guide',
    title: 'How to write a Dotpane pane',
    description:
      'Read this before writing a pane: the four files, the manifest, the `dash` API and the sandbox rules.',
    scope: 'read',
    input: z.strictObject({}),
    annotations: READ,
    run: () => Promise.resolve({ guide: PANE_GUIDE }),
  }),
  tool({
    name: 'list_pane_templates',
    title: 'List pane templates',
    description:
      'Small, complete panes to start from: one number, a list, a table, a chart, an API with a key, Basic sign-in, saved state, notifying the user’s own channel. Each says when to use it.',
    scope: 'read',
    input: z.strictObject({}),
    annotations: READ,
    run: () =>
      Promise.resolve({
        templates: paneTemplates().map((t) => ({ id: t.id, name: t.name, use: t.use })),
      }),
  }),
  tool({
    name: 'get_pane_template',
    title: 'Get a pane template',
    description:
      "A template's four files (index.html, style.css, component.js, manifest.json). They pass check_pane as they are; change the URL, the fields read and the names, then create_pane.",
    scope: 'read',
    input: z.strictObject({
      id: z
        .string()
        .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/u)
        .max(64),
    }),
    annotations: READ,
    run: (_ctx, { id }) => {
      const t = paneTemplates().find((x) => x.id === id);
      if (t === undefined) throw notFound();
      return Promise.resolve({ id: t.id, name: t.name, use: t.use, files: t.files });
    },
  }),
  tool({
    name: 'list_canvases',
    title: 'List canvases',
    description: "The user's canvases, with how many panes each has and its link.",
    scope: 'read',
    input: z.strictObject({}),
    annotations: READ,
    run: async (ctx) => ({
      canvases: (await ctx.canvases.list(ctx.user)).map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind,
        columns: c.columns,
        panes: c.instanceCount,
        url: canvasUrl(ctx, c.id),
      })),
    }),
  }),
  tool({
    name: 'get_canvas',
    title: 'Read a canvas',
    description: 'One canvas: its grid and the panes placed on it, with position and settings.',
    scope: 'read',
    input: z.strictObject({ canvasId: Id }),
    annotations: READ,
    run: async (ctx, { canvasId }) => {
      // Read directly, so looking doesn't change which canvas the user last opened.
      const canvas = await ctx.repos.canvases.get(ctx.user.id, canvasId);
      if (canvas === undefined) throw notFound();
      const rows = await ctx.repos.instances.listByCanvas(ctx.user.id, canvasId);
      return {
        id: canvas.id,
        name: canvas.name,
        kind: canvas.kind,
        columns: canvas.columns,
        url: canvasUrl(ctx, canvas.id),
        placed: rows.map((r) => ({
          instanceId: r.instance.id,
          paneId: r.instance.paneId,
          paneName: r.paneName,
          x: r.instance.x,
          y: r.instance.y,
          w: r.instance.w,
          h: r.instance.h,
          settings: r.instance.props,
        })),
      };
    },
  }),
  tool({
    name: 'list_panes',
    title: 'List panes',
    description: "The user's panes: name, latest version, and how many canvases use each.",
    scope: 'read',
    input: z.strictObject({}),
    annotations: READ,
    run: async (ctx) => ({
      panes: (await ctx.panes.list(ctx.user)).map((p) => ({
        id: p.id,
        name: p.name,
        latestVersion: p.latestVersionNumber,
        usedOnCanvases: p.usedOnCanvases,
        fromGallery: p.gallerySlug,
        url: paneUrl(ctx, p.id),
      })),
    }),
  }),
  tool({
    name: 'get_pane',
    title: 'Read a pane',
    description: "One pane's four files (its current draft), versions and the canvases using it.",
    scope: 'read',
    input: z.strictObject({ paneId: Id }),
    annotations: READ,
    run: async (ctx, { paneId }) => {
      const d = await ctx.panes.detail(ctx.user, paneId);
      return {
        id: d.id,
        name: d.name,
        fromGallery: d.gallerySlug,
        files: d.draft,
        latestVersion: d.versions.at(-1)?.number ?? null,
        usedOn: d.usages.map((u) => ({ canvasId: u.canvasId, canvasName: u.canvasName })),
        url: paneUrl(ctx, d.id),
      };
    },
  }),
  tool({
    name: 'list_gallery',
    title: 'Search the Gallery',
    description:
      "Dotpane's ready-made panes. Filter by words in the name, summary or tags, or by one tag.",
    scope: 'read',
    input: z.strictObject({
      query: z.string().max(100).optional(),
      tag: z.string().max(24).optional(),
      limit: z.int().min(1).max(50).optional(),
    }),
    annotations: READ,
    run: async (ctx, { query, tag, limit }) => {
      const words = (query ?? '').toLowerCase().split(/\s+/u).filter(Boolean);
      const all = await ctx.gallery.list(ctx.user);
      const hits = all.filter((g) => {
        const text = `${g.name} ${g.summary} ${g.tags.join(' ')}`.toLowerCase();
        return (tag === undefined || g.tags.includes(tag)) && words.every((w) => text.includes(w));
      });
      return {
        total: hits.length,
        panes: hits.slice(0, limit ?? 20).map((g) => ({
          slug: g.slug,
          name: g.name,
          summary: g.summary,
          tags: g.tags,
          plan: g.plan,
          available: g.available,
          refresh: g.refresh,
          settings: g.manifest.props,
          secretSlots: Object.keys(g.manifest.secrets),
          network: g.manifest.network,
        })),
      };
    },
  }),
  tool({
    name: 'list_secrets',
    title: 'List key names',
    description:
      "The names of the user's secrets and the hosts each may be sent to, to use as manifest slot names. Values are never available.",
    scope: 'read',
    input: z.strictObject({}),
    annotations: READ,
    // SEC-22: the name and allowed hosts only; not the value, its hint or anything derived from it.
    run: async (ctx) => ({
      secrets: (await ctx.secrets.list(ctx.user)).map((s) => ({
        name: s.name,
        allowedHosts: s.allowedHosts,
      })),
    }),
  }),
  tool({
    name: 'check_pane',
    title: 'Check pane files',
    description:
      'Checks the four files as Save version would (sizes and manifest) and lists every problem. Saves nothing.',
    scope: 'read',
    input: z.strictObject(Files),
    annotations: READ,
    run: (ctx, files) => Promise.resolve(ctx.panes.checkCode(files)),
  }),
  tool({
    name: 'create_canvas',
    title: 'Create a canvas',
    description:
      'A new, empty canvas: a "dashboard" (a grid of columns, the default) or a "board" (an endless canvas where x and y may be negative). Returns its id and link.',
    scope: 'build',
    input: CreateCanvasRequestSchema,
    annotations: CREATE,
    run: async (ctx, body) => {
      const c = await ctx.canvases.create(ctx.user, body);
      return {
        id: c.id,
        name: c.name,
        kind: c.kind,
        columns: c.columns,
        url: canvasUrl(ctx, c.id),
      };
    },
  }),
  tool({
    name: 'create_pane',
    title: 'Create a pane',
    description:
      'A new pane from its four files, saved as version 1 so it can go on a canvas. Nothing is created if a file is invalid; the problems are returned.',
    scope: 'build',
    input: z.strictObject({ name: PaneName, ...Files }),
    annotations: CREATE,
    run: async (ctx, { name, ...files }) => {
      const p = await ctx.panes.createWithCode(ctx.user, name, files);
      return { id: p.id, name: p.name, version: 1, url: paneUrl(ctx, p.id) };
    },
  }),
  tool({
    name: 'update_pane',
    title: 'Update a pane',
    description:
      "Replaces a pane's four files and saves them as its next version; canvases using it update. Invalid files change nothing.",
    scope: 'build',
    input: z.strictObject({ paneId: Id, name: PaneName.optional(), ...Files }),
    annotations: REPLACE,
    run: async (ctx, { paneId, name, ...files }) => {
      const saved = await ctx.panes.updateCode(ctx.user, paneId, files, name);
      return {
        id: paneId,
        version: saved.number,
        changed: saved.created,
        url: paneUrl(ctx, paneId),
      };
    },
  }),
  tool({
    name: 'add_pane_to_canvas',
    title: 'Place a pane on a canvas',
    description:
      'Places a saved pane on a canvas, at x, y (grid cells, both or neither) and an optional size, with optional settings. Without a position it goes in the first free spot.',
    scope: 'build',
    input: z
      .strictObject({
        canvasId: Id,
        paneId: Id,
        x: z.int().min(0).max(10_000).optional(),
        y: z.int().min(0).max(10_000).optional(),
        w: z.int().min(1).max(24).optional(),
        h: z.int().min(1).max(40).optional(),
        settings: Props.optional(),
      })
      .refine((v) => (v.x === undefined) === (v.y === undefined), 'x and y go together'),
    annotations: CREATE,
    run: async (ctx, { canvasId, settings, ...place }) => {
      const placed = await ctx.instances.create(ctx.user, canvasId, place);
      if (settings !== undefined && Object.keys(settings).length > 0) {
        try {
          await ctx.instances.updateProps(ctx.user, placed.id, settings);
        } catch (e) {
          // Invalid settings: the placement is taken back, so nothing half-done is left.
          await ctx.instances.remove(ctx.user, placed.id);
          throw e;
        }
      }
      return {
        instanceId: placed.id,
        x: placed.x,
        y: placed.y,
        w: placed.w,
        h: placed.h,
        url: canvasUrl(ctx, canvasId),
      };
    },
  }),
  tool({
    name: 'set_pane_settings',
    title: 'Change a placed pane’s settings',
    description:
      "Replaces the settings of a pane on a canvas (checked against its manifest's props).",
    scope: 'build',
    input: z.strictObject({ instanceId: Id, settings: Props }),
    annotations: REPLACE,
    run: async (ctx, { instanceId, settings }) => {
      const updated = await ctx.instances.updateProps(ctx.user, instanceId, settings);
      return { instanceId: updated.id, settings: updated.props };
    },
  }),
  tool({
    name: 'use_gallery_pane',
    title: 'Add a Gallery pane',
    description:
      "Copies a Gallery pane into the user's panes under a name, and places it on a canvas if canvasId is given (with optional settings). Secrets are bound by the user in Dotpane.",
    scope: 'build',
    input: z.strictObject({
      slug: GallerySlugSchema,
      name: PaneName,
      canvasId: Id.nullable(),
      settings: Props.optional(),
    }),
    annotations: CREATE,
    run: async (ctx, { slug, name, canvasId, settings }) => {
      const used = await ctx.gallery.use(ctx.user, slug, {
        name,
        canvasId,
        ...(settings === undefined ? {} : { props: settings }),
      });
      return {
        paneId: used.paneId,
        instanceId: used.instanceId,
        url: canvasId === null ? paneUrl(ctx, used.paneId) : canvasUrl(ctx, canvasId),
      };
    },
  }),
];

export const toolByName = (name: string) => TOOLS.find((t) => t.name === name);

/** tools/list for a token: a read token sees only read-only tools. */
export function listTools(scope: ToolScope) {
  return TOOLS.filter((t) => scope === 'build' || t.scope === 'read').map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: z.toJSONSchema(t.input, { io: 'input', unrepresentable: 'any' }),
    annotations: { title: t.title, ...t.annotations },
  }));
}
