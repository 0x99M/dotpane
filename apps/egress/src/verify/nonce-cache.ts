// TDD §9.2 step 4: nonces seen in the last 60 s, in memory (egress runs as one replica in Phase 1).
// A nonce is only ever inserted once (a repeat is rejected), so insertion order is age order and
// the oldest entry is both the least recently used and the first to expire.
import { EGRESS } from '@dotpane/shared';

export class NonceCache {
  readonly #seen = new Map<string, number>();
  readonly #capacity: number;
  readonly #ttlMs: number;

  constructor(capacity: number = EGRESS.nonceCacheSize, ttlMs: number = EGRESS.nonceTtlMs) {
    this.#capacity = capacity;
    this.#ttlMs = ttlMs;
  }

  get size(): number {
    return this.#seen.size;
  }

  /**
   * Records the nonce and returns true, or returns false if it was seen within the TTL.
   * Synchronous, so two concurrent requests with the same nonce cannot both pass (TC-EG-034).
   */
  checkAndAdd(nonce: string, nowMs: number): boolean {
    this.#prune(nowMs);
    const seenAt = this.#seen.get(nonce);
    if (seenAt !== undefined && nowMs - seenAt < this.#ttlMs) return false;
    this.#seen.delete(nonce);
    while (this.#seen.size >= this.#capacity) {
      const oldest = this.#seen.keys().next();
      if (oldest.done === true) break;
      this.#seen.delete(oldest.value);
    }
    this.#seen.set(nonce, nowMs);
    return true;
  }

  #prune(nowMs: number): void {
    for (const [nonce, seenAt] of this.#seen) {
      if (nowMs - seenAt < this.#ttlMs) return;
      this.#seen.delete(nonce);
    }
  }
}
