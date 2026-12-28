// Per-instance pane storage (FR-09, TDD §13). Ownership is checked before the rate limit, so
// another user can't spend this instance's write budget (SEC-11, SEC-19).
import type { Repositories, User } from '@dotpane/db';
import { type JsonValue, jsonByteLength } from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';

import type { Config } from '../config/env.ts';
import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import { enforce, type RateLimiter } from '../ratelimit/rate-limiter.ts';
import { CONFIG, RATE_LIMITER, REPOS } from '../tokens.ts';

const MINUTE_MS = 60_000;

@Injectable()
export class StorageService {
  readonly #repos: Repositories;
  readonly #config: Config;
  readonly #limiter: RateLimiter;

  constructor(
    @Inject(REPOS) repos: Repositories,
    @Inject(CONFIG) config: Config,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
  ) {
    this.#repos = repos;
    this.#config = config;
    this.#limiter = limiter;
  }

  async keys(user: User, instanceId: string): Promise<{ keys: string[] }> {
    await this.#owned(user, instanceId);
    return { keys: await this.#repos.storage.keys(user.id, instanceId) };
  }

  async get(user: User, instanceId: string, key: string): Promise<{ value: JsonValue }> {
    await this.#owned(user, instanceId);
    const row = await this.#repos.storage.get(user.id, instanceId, key);
    if (row === undefined) throw notFound();
    return { value: row.value as JsonValue };
  }

  /** FR-09.2: value ≤ 64 KB serialised (413); keys and total bytes checked atomically (409). */
  async set(user: User, instanceId: string, key: string, value: JsonValue): Promise<void> {
    await this.#owned(user, instanceId);
    await this.#rateLimit(instanceId);
    const { storageValueBytes, storageKeysPerInstance, storageBytesPerInstance } =
      this.#config.limits;
    const bytes = jsonByteLength(value);
    if (bytes > storageValueBytes)
      throw new AppError(413, 'VALIDATION_FAILED', 'The value is too large.', {
        errors: [
          { path: 'value', message: `must be at most ${String(storageValueBytes)} bytes as JSON` },
        ],
      });
    const ok = await this.#repos.storage.set(user.id, instanceId, key, value, bytes, {
      maxKeys: storageKeysPerInstance,
      maxTotalBytes: storageBytesPerInstance,
    });
    if (!ok) throw notFound();
  }

  /** Removing a key that isn't there is not an error (dash.storage.remove is idempotent). */
  async remove(user: User, instanceId: string, key: string): Promise<void> {
    await this.#owned(user, instanceId);
    await this.#rateLimit(instanceId);
    await this.#repos.storage.remove(user.id, instanceId, key);
  }

  async #owned(user: User, instanceId: string): Promise<void> {
    if ((await this.#repos.instances.get(user.id, instanceId)) === undefined) throw notFound();
  }

  /** `rl:storage:{instanceId}`, sliding window; fails closed without Redis (OQ-39). */
  #rateLimit(instanceId: string): Promise<void> {
    return enforce(() =>
      this.#limiter.slidingWindow(
        `rl:storage:${instanceId}`,
        this.#config.limits.storageWritesPerMinute,
        MINUTE_MS,
      ),
    );
  }
}
