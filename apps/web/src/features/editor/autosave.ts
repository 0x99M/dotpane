// Draft autosave (FR-04.3): 800 ms after typing stops, one PUT at a time with all four files,
// and a status the header shows ("Saved" / "Saving…" / "Save failed — retry").
import type { DraftFilesSchema } from '@dotpane/shared';
import type * as z from 'zod';

export type Draft = z.infer<typeof DraftFilesSchema>;
export type AutosaveStatus = 'saved' | 'pending' | 'saving' | 'failed';

export const AUTOSAVE_DELAY_MS = 800;

export interface AutosaverOptions {
  /** PUT /panes/:id/draft. */
  save: (draft: Draft) => Promise<unknown>;
  delayMs?: number;
  onStatus: (status: AutosaveStatus) => void;
  /** After each successful save, with what was saved. */
  onSaved?: (draft: Draft) => void;
  onError?: (error: unknown) => void;
}

export class DraftAutosaver {
  #pending: Draft | undefined;
  #failed: Draft | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #inflight: Promise<void> | undefined;
  #status: AutosaveStatus = 'saved';
  #disposed = false;
  readonly #options: AutosaverOptions;

  constructor(options: AutosaverOptions) {
    this.#options = options;
  }

  get status(): AutosaveStatus {
    return this.#status;
  }

  /** The draft changed: save it once typing pauses. */
  change(draft: Draft): void {
    if (this.#disposed) return;
    this.#pending = draft;
    this.#failed = undefined;
    this.#set('pending');
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      void this.flush();
    }, this.#options.delayMs ?? AUTOSAVE_DELAY_MS);
  }

  /** "Save failed — retry": sends the draft that failed again, now. */
  retry(): Promise<void> {
    if (this.#failed !== undefined && this.#pending === undefined) this.#pending = this.#failed;
    return this.flush();
  }

  /** Saves pending changes now (before Save version, or when leaving); resolves when done. */
  async flush(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    while (this.#inflight !== undefined) await this.#inflight;
    const draft = this.#pending;
    if (draft === undefined || this.#disposed) return;
    this.#pending = undefined;
    this.#inflight = this.#send(draft);
    try {
      await this.#inflight;
    } finally {
      this.#inflight = undefined;
    }
    if (this.#hasPending()) await this.flush();
  }

  /** True when everything typed has been saved. */
  get clean(): boolean {
    return (
      this.#pending === undefined && this.#failed === undefined && this.#inflight === undefined
    );
  }

  dispose(): void {
    this.#disposed = true;
    clearTimeout(this.#timer);
  }

  #hasPending(): boolean {
    return this.#pending !== undefined;
  }

  async #send(draft: Draft): Promise<void> {
    this.#set('saving');
    try {
      await this.#options.save(draft);
      this.#failed = undefined;
      if (!this.#hasPending()) this.#set('saved');
      this.#options.onSaved?.(draft);
    } catch (error) {
      // Keep it for retry, unless newer typing has replaced it.
      if (!this.#hasPending()) {
        this.#failed = draft;
        this.#set('failed');
      }
      this.#options.onError?.(error);
    }
  }

  #set(status: AutosaveStatus): void {
    this.#status = status;
    if (!this.#disposed) this.#options.onStatus(status);
  }
}
