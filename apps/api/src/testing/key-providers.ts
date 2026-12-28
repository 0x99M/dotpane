import { type KeyProvider, KmsUnavailableError } from '@dotpane/crypto';

/** Wraps a KeyProvider: counts calls, and can be switched to fail like an unreachable KMS. */
export class ControllableKeyProvider implements KeyProvider {
  readonly calls = { wrap: 0, unwrap: 0 };
  down = false;
  readonly #inner: KeyProvider;

  constructor(inner: KeyProvider) {
    this.#inner = inner;
  }

  get keyId(): string {
    return this.#inner.keyId;
  }

  wrap(plaintext: Buffer): Promise<string> {
    this.calls.wrap += 1;
    return this.down ? this.#unavailable() : this.#inner.wrap(plaintext);
  }

  unwrap(wrapped: string, keyId: string): Promise<Buffer> {
    this.calls.unwrap += 1;
    return this.down ? this.#unavailable() : this.#inner.unwrap(wrapped, keyId);
  }

  health(): Promise<boolean> {
    return this.down ? Promise.resolve(false) : this.#inner.health();
  }

  #unavailable(): Promise<never> {
    return Promise.reject(new KmsUnavailableError('test: KMS down'));
  }
}
