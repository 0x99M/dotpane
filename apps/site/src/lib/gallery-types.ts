// The shape of src/data/gallery.json (SITE-P20, SITE-P21), written by scripts/gallery-sync.ts.
// What a visitor may see about a Gallery pane, and nothing of its code.
import type { Category } from './gallery-categories.ts';

export interface GalleryVersion {
  slug: string;
  name: string;
  /** manifest.json's description. */
  description: string;
  /** gallery.json's summary: one line for cards. */
  summary: string;
  /** gallery.json's note about the service (OQ-98), or null. */
  note: string | null;
  /** LR-89: a teaching example to adapt, not in the app's Gallery ("Use this pane" is hidden). */
  example: boolean;
  /** How often it calls out, for people; null if it never does. */
  refresh: string | null;
  steps: { head: string; text: string }[];
  /** Default size on the grid: columns, rows. */
  size: [number, number];
  /** The only hosts it can call (manifest `network`). */
  hosts: string[];
  /** The labels of the secrets it needs. */
  keys: string[];
  /** The labels of its settings. */
  settings: string[];
  /** As in the app (OQ-98): uses the reader's account, a public service, or nothing. */
  kind: 'account' | 'public' | 'none';
  /** Every key it needs says it is free to get. */
  freeKey: boolean;
  /** The picture's size in CSS pixels (it is stored at twice that). */
  width: number;
  height: number;
  /** Hash of what the picture was made from (scripts/gallery-sync.ts). */
  shot: string;
}

export interface GalleryPair extends GalleryVersion {
  order: number;
  tags: string[];
  category: Category;
  /** Its Max version (OQ-88), or null. */
  max: GalleryVersion | null;
  /**
   * YYYY-MM-DD: the day the text of the pane's page last changed, its sitemap lastmod (SITE-05).
   * Kept by scripts/gallery-sync.ts: carried over while `pageText` is the same, today when not.
   */
  updated: string;
}

export interface GalleryData {
  panes: GalleryPair[];
}
