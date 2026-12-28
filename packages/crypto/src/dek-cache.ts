// Unwrapped DEKs in api memory: LRU, max 1,000, TTL 5 min (TDD §10.1). Evicted keys are zero-filled.

interface Entry {
  keyId: string;
  dek: Buffer;
  expiresAt: number;
}

export class DekCache {
  readonly #entries = new Map<string, Entry>();
  readonly #max: number;
  readonly #ttlMs: number;
  readonly #now: () => number;

  constructor(options: { max?: number; ttlMs?: number; now?: () => number } = {}) {
    this.#max = options.max ?? 1000;
    this.#ttlMs = options.ttlMs ?? 5 * 60_000;
    this.#now = options.now ?? Date.now;
  }

  get size(): number {
    return this.#entries.size;
  }

  get(userId: string, keyId: string): Buffer | undefined {
    const entry = this.#entries.get(userId);
    if (entry === undefined) return undefined;
    if (entry.keyId !== keyId || entry.expiresAt <= this.#now()) {
      this.delete(userId);
      return undefined;
    }
    this.#entries.delete(userId); // refresh recency
    this.#entries.set(userId, entry);
    return entry.dek;
  }

  set(userId: string, keyId: string, dek: Buffer): void {
    this.delete(userId);
    this.#entries.set(userId, { keyId, dek, expiresAt: this.#now() + this.#ttlMs });
    for (const oldest of this.#entries.keys()) {
      if (this.#entries.size <= this.#max) break;
      this.delete(oldest); // Map iteration order is insertion order: oldest first
    }
  }

  /** Secret update or account deletion for this user (TDD §10.1). */
  delete(userId: string): void {
    const entry = this.#entries.get(userId);
    if (entry === undefined) return;
    entry.dek.fill(0);
    this.#entries.delete(userId);
  }

  clear(): void {
    for (const userId of [...this.#entries.keys()]) this.delete(userId);
  }
}
