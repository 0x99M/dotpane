// Debounced, serialized layout saves with optimistic concurrency (FR-03.4, TDD §5.2):
// - changes are sent `delayMs` after the last one, always as the full item set (OQ-28);
// - one PUT at a time; changes made while one is in flight go next, with the new version;
// - 409 LAYOUT_CONFLICT means another tab saved first: saving stops until `resume()` (after the
//   page reloads the canvas); any other failure drops the change so the page can show the
//   server's layout again.
// The layoutVersion is read when each request is sent, because adding or removing a pane also
// bumps it on the server (TC-LY-009) and the page refetches the canvas then.
// A board's sections (FR-03.10) travel with the layout: a sections change stays pending until it
// is sent, even when later changes only move panes.
import type { LayoutItem, Section } from '@dotpane/shared';

import { isApiError } from '../../lib/api/client.ts';

export type SaverStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'conflict' | 'error';

export interface LayoutSaverOptions {
  /** The canvas's current layoutVersion (from the page's cache). */
  version: () => number;
  /** PUT /canvases/:id/layout; resolves with the new layoutVersion. */
  save: (items: LayoutItem[], layoutVersion: number, sections?: Section[]) => Promise<number>;
  delayMs?: number;
  onStatus?: (status: SaverStatus) => void;
  /** After each successful PUT, with what was saved. */
  onSaved?: (layoutVersion: number, items: LayoutItem[], sections?: Section[]) => void;
  onConflict?: () => void;
  onError?: (error: unknown) => void;
}

export const LAYOUT_SAVE_DELAY_MS = 600;

export class LayoutSaver {
  #pending: LayoutItem[] | undefined;
  #pendingSections: Section[] | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #inflight: Promise<void> | undefined;
  #blocked = false;
  #disposed = false;
  readonly #options: LayoutSaverOptions;

  constructor(options: LayoutSaverOptions) {
    this.#options = options;
  }

  /** Changes waiting to be sent, or being sent. */
  get busy(): boolean {
    return this.#pending !== undefined || this.#inflight !== undefined;
  }

  get blocked(): boolean {
    return this.#blocked;
  }

  schedule(items: LayoutItem[], sections?: Section[]): void {
    if (this.#blocked || this.#disposed) return;
    this.#pending = items;
    if (sections !== undefined) this.#pendingSections = sections;
    this.#status('pending');
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      void this.flush();
    }, this.#options.delayMs ?? LAYOUT_SAVE_DELAY_MS);
  }

  /** Sends pending changes now (e.g. before adding or removing a pane), and waits for them. */
  async flush(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    while (this.#inflight !== undefined) await this.#inflight;
    const items = this.#pending;
    if (items === undefined || this.#blocked || this.#disposed) return;
    const sections = this.#pendingSections;
    this.#pending = undefined;
    this.#pendingSections = undefined;
    this.#inflight = this.#send(items, sections);
    try {
      await this.#inflight;
    } finally {
      this.#inflight = undefined;
    }
    // More changes may have arrived while this one was in flight.
    if (this.busy) await this.flush();
  }

  /** After a conflict, once the page has reloaded the canvas: drop local changes, save again. */
  resume(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#pending = undefined;
    this.#pendingSections = undefined;
    this.#blocked = false;
    this.#status('idle');
  }

  dispose(): void {
    this.#disposed = true;
    clearTimeout(this.#timer);
  }

  async #send(items: LayoutItem[], sections: Section[] | undefined): Promise<void> {
    this.#status('saving');
    try {
      const version =
        sections === undefined
          ? await this.#options.save(items, this.#options.version())
          : await this.#options.save(items, this.#options.version(), sections);
      if (this.#pending === undefined) this.#status('saved');
      if (sections === undefined) this.#options.onSaved?.(version, items);
      else this.#options.onSaved?.(version, items, sections);
    } catch (error) {
      this.#pending = undefined;
      this.#pendingSections = undefined;
      if (isApiError(error, 'LAYOUT_CONFLICT')) {
        this.#blocked = true;
        this.#status('conflict');
        this.#options.onConflict?.();
      } else {
        this.#status('error');
        this.#options.onError?.(error);
      }
    }
  }

  #status(status: SaverStatus): void {
    if (!this.#disposed) this.#options.onStatus?.(status);
  }
}
