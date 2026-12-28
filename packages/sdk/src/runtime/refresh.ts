// dash.refresh scheduling (TDD §6.5, TC-RT-022…025): clamp to the minimum, run now, never
// overlap (ticks during a run are skipped, not queued), pause while hidden, and run once on
// becoming visible if a tick was missed.

export interface RefreshHost {
  readonly minSeconds: number;
  isVisible(): boolean;
  /** Errors thrown or rejected by `fn` go to the error overlay (TC-RT-032). */
  report(error: unknown): void;
}

export class RefreshScheduler {
  readonly #host: RefreshHost;
  readonly #tasks = new Set<RefreshTask>();

  constructor(host: RefreshHost) {
    this.#host = host;
  }

  add(seconds: number, fn: () => unknown): () => void {
    const interval = Math.max(
      Number.isFinite(seconds) ? seconds : this.#host.minSeconds,
      this.#host.minSeconds,
    );
    const task = new RefreshTask(interval * 1000, fn, this.#host);
    this.#tasks.add(task);
    task.start();
    return () => {
      task.stop();
      this.#tasks.delete(task);
    };
  }

  /** Called when the host sends `visibility`. */
  visibilityChanged(visible: boolean): void {
    if (visible) for (const task of this.#tasks) task.resume();
  }
}

class RefreshTask {
  readonly #intervalMs: number;
  readonly #fn: () => unknown;
  readonly #host: RefreshHost;
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = false;
  #missed = false;
  #stopped = false;

  constructor(intervalMs: number, fn: () => unknown, host: RefreshHost) {
    this.#intervalMs = intervalMs;
    this.#fn = fn;
    this.#host = host;
  }

  start(): void {
    this.#tick();
    this.#schedule();
  }

  stop(): void {
    this.#stopped = true;
    clearInterval(this.#timer);
  }

  resume(): void {
    if (this.#stopped || !this.#missed || this.#running) return;
    // Catch up once, then keep the normal rhythm from now.
    this.#tick();
    this.#schedule();
  }

  #schedule(): void {
    clearInterval(this.#timer);
    this.#timer = setInterval(() => {
      this.#tick();
    }, this.#intervalMs);
  }

  #tick(): void {
    if (this.#stopped || this.#running) return;
    if (!this.#host.isVisible()) {
      this.#missed = true;
      return;
    }
    this.#missed = false;
    this.#running = true;
    let result: unknown;
    try {
      result = this.#fn();
    } catch (e) {
      this.#running = false;
      this.#host.report(e);
      return;
    }
    Promise.resolve(result).then(
      () => {
        this.#running = false;
      },
      (e: unknown) => {
        this.#running = false;
        this.#host.report(e);
      },
    );
  }
}
