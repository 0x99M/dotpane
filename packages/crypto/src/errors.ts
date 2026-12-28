/** Never carries plaintext, keys or ciphertext in its message. */
export class CryptoError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`crypto error: ${reason}`);
    this.name = 'CryptoError';
    this.reason = reason;
  }
}
