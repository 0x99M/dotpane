// Helpers for the vault tests (T-09).
import { decryptSecret, LocalDevKeyProvider } from '@dotpane/crypto';

import type { TestApi } from './harness.ts';

/** The forms a leaked value could take (TEST-PLAN TC-PX-044). */
export function leakForms(value: string): string[] {
  const bytes = Buffer.from(value, 'utf8');
  return [value, encodeURIComponent(value), bytes.toString('base64'), bytes.toString('base64url')];
}

export function containsLeak(haystack: string, value: string): boolean {
  return leakForms(value).some((form) => haystack.includes(form));
}

/** Decrypts a stored secret the way the proxy will: user's wrapped DEK → DEK → AES-GCM with AAD. */
export async function decryptStored(t: TestApi, secretId: string): Promise<string> {
  const { rows } = await t.database.pool.query<{
    user_id: string;
    iv: Buffer;
    ciphertext: Buffer;
    auth_tag: Buffer;
    wrapped_dek: string;
    kms_key_id: string;
  }>(
    `select s.user_id, s.iv, s.ciphertext, s.auth_tag, u.wrapped_dek, u.kms_key_id
       from secrets s join users u on u.id = s.user_id where s.id = $1`,
    [secretId],
  );
  const row = rows[0];
  if (row === undefined) throw new Error('no such secret');
  if (t.config.kms.provider !== 'local') throw new Error('tests use the local KMS');
  const keys = new LocalDevKeyProvider({ kekHex: t.config.kms.kekHex, nodeEnv: 'test' });
  const dek = await keys.unwrap(row.wrapped_dek, row.kms_key_id);
  return decryptSecret({
    dek,
    iv: row.iv,
    ciphertext: row.ciphertext,
    authTag: row.auth_tag,
    userId: row.user_id,
    secretId,
  });
}
