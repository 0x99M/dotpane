// Per-frame limits (SEC-09, SEC-19; TDD §6.4, OQ-19). The clock is injected so tests use fake time.

export type Take = 'ok' | 'drop' | 'drop-first';

/**
 * At most `max` per fixed window. The first refusal in a window is reported as 'drop-first', so
 * the caller sends one error per window instead of one per dropped message.
 */
export class FixedWindow {
  readonly #max: number;
  readonly #windowMs: number;
  #start = -Infinity;
  #count = 0;
  #refused = false;

  constructor(max: number, windowMs = 1000) {
    this.#max = max;
    this.#windowMs = windowMs;
  }

  take(now: number): Take {
    if (now - this.#start >= this.#windowMs) {
      this.#start = now;
      this.#count = 0;
      this.#refused = false;
    }
    if (this.#count < this.#max) {
      this.#count++;
      return 'ok';
    }
    if (this.#refused) return 'drop';
    this.#refused = true;
    return 'drop-first';
  }
}

/** At most `max` accepted events in any `windowMs` (the fetch budget: 60 per minute). */
export class SlidingWindow {
  readonly #max: number;
  readonly #windowMs: number;
  readonly #times: number[] = [];

  constructor(max: number, windowMs: number) {
    this.#max = max;
    this.#windowMs = windowMs;
  }

  take(now: number): boolean {
    for (let first = this.#times[0]; first !== undefined && now - first >= this.#windowMs;) {
      this.#times.shift();
      first = this.#times[0];
    }
    if (this.#times.length >= this.#max) return false;
    this.#times.push(now);
    return true;
  }
}
