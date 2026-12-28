// AES-256-GCM secret encryption bound to user and row by AAD (TDD §10.1, SEC-16).
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { CryptoError } from './errors.ts';

const IV_BYTES = 12;
const TAG_BYTES = 16;

export function secretAad(userId: string, secretId: string): string {
  return `dotpane:secret:v1:${userId}:${secretId}`;
}

export interface SealedSecret {
  iv: Buffer;
  ciphertext: Buffer;
  authTag: Buffer;
}

function assertDek(dek: Buffer): void {
  if (dek.length !== 32) throw new CryptoError('data key must be 32 bytes');
}

export function encryptSecret(input: {
  dek: Buffer;
  plaintext: string;
  userId: string;
  secretId: string;
}): SealedSecret {
  assertDek(input.dek);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', input.dek, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(secretAad(input.userId, input.secretId), 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(input.plaintext, 'utf8'), cipher.final()]);
  return { iv, ciphertext, authTag: cipher.getAuthTag() };
}

export function decryptSecret(
  input: SealedSecret & { dek: Buffer; userId: string; secretId: string },
): string {
  assertDek(input.dek);
  if (input.iv.length !== IV_BYTES || input.authTag.length !== TAG_BYTES)
    throw new CryptoError('malformed sealed secret');
  try {
    const decipher = createDecipheriv('aes-256-gcm', input.dek, input.iv, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(secretAad(input.userId, input.secretId), 'utf8'));
    decipher.setAuthTag(input.authTag);
    return Buffer.concat([decipher.update(input.ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new CryptoError('decryption failed (wrong key, AAD or tampered data)');
  }
}
