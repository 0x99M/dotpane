// KeyProvider (TDD §10.2) and the dev/test-only LocalDevKeyProvider.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { CryptoError } from './errors.ts';
import { sha256Hex } from './primitives.ts';

export interface KeyProvider {
  readonly keyId: string;
  wrap(plaintext: Buffer): Promise<string>;
  unwrap(wrapped: string, keyId: string): Promise<Buffer>;
  health(): Promise<boolean>;
}

/** AES-256-GCM with LOCAL_KEK. Refuses to exist when NODE_ENV=production (SEC-10). */
export class LocalDevKeyProvider implements KeyProvider {
  readonly keyId: string;
  readonly #kek: Buffer;

  constructor(options: { kekHex: string; nodeEnv: string | undefined }) {
    if (options.nodeEnv === 'production') {
      throw new CryptoError('LocalDevKeyProvider must not be used in production (SEC-10)');
    }
    if (!/^[0-9a-fA-F]{64}$/.test(options.kekHex))
      throw new CryptoError('LOCAL_KEK must be 64 hex chars');
    this.#kek = Buffer.from(options.kekHex, 'hex');
    this.keyId = `local-dev-v1:${sha256Hex(this.#kek).slice(0, 12)}`;
  }

  wrap(plaintext: Buffer): Promise<string> {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#kek, iv);
    cipher.setAAD(Buffer.from(this.keyId));
    const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Promise.resolve(
      ['v1', iv, cipher.getAuthTag(), ct]
        .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
        .join('.'),
    );
  }

  unwrap(wrapped: string, keyId: string): Promise<Buffer> {
    if (keyId !== this.keyId) return Promise.reject(new CryptoError('unknown key id'));
    const [version, iv, tag, ct] = wrapped.split('.');
    if (version !== 'v1' || iv === undefined || tag === undefined || ct === undefined) {
      return Promise.reject(new CryptoError('malformed wrapped key'));
    }
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.#kek, Buffer.from(iv, 'base64url'));
      decipher.setAAD(Buffer.from(this.keyId));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Promise.resolve(
        Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]),
      );
    } catch {
      return Promise.reject(new CryptoError('unwrap failed'));
    }
  }

  health(): Promise<boolean> {
    return Promise.resolve(true);
  }
}
