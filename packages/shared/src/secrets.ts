// Secret display rules (FR-08.2, TDD §8.2 step 11, OQ-13).

/**
 * True for anything that is, or was cut from, a Google service account's key file (FR-07.10). Such
 * a value holds a private key: it is never put into a request as it is (SEC-34), and its hint
 * shows none of it.
 */
export function looksLikeGoogleKeyFile(value: string): boolean {
  return /"type"\s*:\s*"service_account"/u.test(value) && value.includes('"private_key"');
}

/** What a Google key file shows in place of its first and last characters. */
export const GOOGLE_KEY_FILE_HINT = 'Google key file';

/**
 * First 4 + last 4 characters for values of 16+ characters, otherwise "••••". A Google key file
 * is JSON, so its ends say nothing: it shows what it is.
 */
export function secretHint(value: string): string {
  if (looksLikeGoogleKeyFile(value)) return GOOGLE_KEY_FILE_HINT;
  const chars = Array.from(value); // code points, so surrogate pairs stay whole
  return chars.length >= 16 ? `${chars.slice(0, 4).join('')}…${chars.slice(-4).join('')}` : '••••';
}

/** Values under 8 characters are not scrubbed from responses (too many false positives). */
export function isWeakSecret(value: string): boolean {
  return Array.from(value).length < 8;
}
