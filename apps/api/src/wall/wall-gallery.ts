// OQ-161: Gallery panes that fill the free places of a young wall (FR-21.5), anyone can read them.
// Only panes that call nowhere and need no key may be on the list: they run as public panes do,
// in the sandboxed frame with no hosts and the page's refusing transport (SEC-35). A pane on the
// list that isn't so stops the api's start, so the list can't drift into one that calls out.
import { sha256Hex } from '@dotpane/crypto';
import { galleryIndex, readGalleryCode } from '@dotpane/gallery';
import {
  type JsonValue,
  type WallCode,
  type WallGallery,
  type WallGalleryPane,
  wallDay,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';

import type { Config } from '../config/env.ts';
import type { Clock } from '../clock.ts';
import { notFound } from '../http/params.ts';
import { parseManifest } from '../panes/manifest.ts';
import { CLOCK, CONFIG } from '../tokens.ts';

/** Dotpane's choice: games, tools and things to look at, each working with no network at all. */
export const WALL_GALLERY = [
  'clock',
  'pocket-synth',
  'pixel-pad',
  'moon-phase',
  'night-sky',
  'decision-wheel',
  'dice-roller',
  'sudoku',
  'sliding-puzzle',
  'mine-grid',
  'periodic-table',
  'year-progress',
  'breathing',
  'color-palette',
  'typing-test',
  'quote-of-the-day',
  'calculator',
  'month-calendar',
] as const;

/** Why a Gallery pane can't fill a place on the wall, or null if it can. */
export function wallGalleryRefusal(
  entry: { plan: string; example?: true | undefined },
  manifest: { network: readonly string[]; secrets: Readonly<Record<string, unknown>> },
): string | null {
  if (entry.example === true) return 'is a teaching example';
  if (entry.plan !== 'pro') return 'is for Max only';
  if (manifest.network.length > 0) return 'calls out';
  if (Object.keys(manifest.secrets).length > 0) return 'needs a key';
  return null;
}

/** The day's order: by `sha256(slug || day)`, the same for everyone all day. */
export function wallGalleryOrder(slugs: readonly string[], day: string): string[] {
  const key = (slug: string) => sha256Hex(`${slug}${day}`);
  return [...slugs].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

@Injectable()
export class WallGalleryService {
  readonly #clock: Clock;
  readonly #panes: ReadonlyMap<string, WallGalleryPane>;

  constructor(@Inject(CONFIG) config: Config, @Inject(CLOCK) clock: Clock) {
    this.#clock = clock;
    const index = new Map(galleryIndex().map((p) => [p.slug, p]));
    this.#panes = new Map(
      WALL_GALLERY.map((slug) => {
        const entry = index.get(slug);
        if (entry === undefined) throw new Error(`wall gallery: "${slug}" is not in the Gallery`);
        const parsed = parseManifest(entry.manifest, config.limits.manifestBytes);
        if (!parsed.ok) throw new Error(`wall gallery: ${slug}/manifest.json is invalid`);
        const manifest = parsed.value;
        const refusal = wallGalleryRefusal(entry, manifest);
        if (refusal !== null) throw new Error(`wall gallery: "${slug}" ${refusal}`);
        const props: Record<string, JsonValue> = {};
        for (const [name, def] of Object.entries(manifest.props))
          if (def.default !== undefined) props[name] = def.default;
        const [w, h] = manifest.size.default;
        return [slug, { slug, name: manifest.name, summary: entry.summary, w, h, props }];
      }),
    );
  }

  /** FR-21.5, OQ-161: the list, in the day's order, without code. */
  today(): WallGallery {
    const day = wallDay(this.#clock.now());
    const panes = wallGalleryOrder([...this.#panes.keys()], day).flatMap((slug) => {
      const pane = this.#panes.get(slug);
      return pane === undefined ? [] : [pane];
    });
    return { day, panes };
  }

  /** A listed pane's files; any other slug is 404, so this never serves the rest of the Gallery. */
  code(slug: string): WallCode {
    if (!this.#panes.has(slug)) throw notFound();
    return readGalleryCode(slug);
  }
}
