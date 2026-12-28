// Per-user data keys (TDD §10.1). Callers always get a private copy of the DEK, which they
// zero-fill after use: the cached buffer may be evicted (and zero-filled) by another request at
// any await point, and a DEK zeroed mid-use would encrypt under an all-zero key.
import { type DekCache, generateDataKey, type KeyProvider } from '@dotpane/crypto';
import type { Repositories } from '@dotpane/db';
import { Inject, Injectable } from '@nestjs/common';

import { AppError } from '../http/problem.ts';
import { DEK_CACHE, KEY_PROVIDER, REPOS } from '../tokens.ts';

@Injectable()
export class DataKeyService {
  readonly #repos: Repositories;
  readonly #keys: KeyProvider;
  readonly #cache: DekCache;

  constructor(
    @Inject(REPOS) repos: Repositories,
    @Inject(KEY_PROVIDER) keys: KeyProvider,
    @Inject(DEK_CACHE) cache: DekCache,
  ) {
    this.#repos = repos;
    this.#keys = keys;
    this.#cache = cache;
  }

  /**
   * The user's DEK. The first secret creates it: 32 random bytes, wrapped by the KMS and stored
   * once (a concurrent first secret that loses the race uses the stored one). KMS failures
   * surface as KmsUnavailableError (503) before anything is written.
   */
  async dekFor(userId: string): Promise<Buffer> {
    const user = await this.#repos.users.get(userId);
    if (user === undefined) throw new AppError(401, 'UNAUTHENTICATED');
    if (user.wrappedDek !== null && user.kmsKeyId !== null)
      return this.#unwrap(userId, user.wrappedDek, user.kmsKeyId);

    const fresh = generateDataKey();
    const wrapped = await this.#keys.wrap(fresh);
    const stored = await this.#repos.users.setDataKeyIfAbsent(userId, wrapped, this.#keys.keyId);
    if (stored?.wrappedDek === wrapped) {
      this.#cache.set(userId, this.#keys.keyId, Buffer.from(fresh));
      return fresh;
    }
    fresh.fill(0);
    if (stored?.wrappedDek == null || stored.kmsKeyId === null)
      throw new Error('data key missing after setDataKeyIfAbsent');
    return this.#unwrap(userId, stored.wrappedDek, stored.kmsKeyId);
  }

  /** Secret update and account deletion (TDD §10.1, TC-CR-012). */
  evict(userId: string): void {
    this.#cache.delete(userId);
  }

  async #unwrap(userId: string, wrapped: string, keyId: string): Promise<Buffer> {
    const cached = this.#cache.get(userId, keyId);
    if (cached !== undefined) return Buffer.from(cached);
    const dek = await this.#keys.unwrap(wrapped, keyId);
    this.#cache.set(userId, keyId, dek);
    return Buffer.from(dek);
  }
}
