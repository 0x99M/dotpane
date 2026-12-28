// A Google service account's key file for tests (FR-07.10): the shape Google Cloud gives out,
// around a key made here, in memory, on each run. Nothing in it works anywhere.
import { generateRsaKeyPairPem } from '@dotpane/crypto';

export interface TestGoogleKey {
  /** The file's contents, as a user pastes them into Keys. */
  file: string;
  clientEmail: string;
  /** The PEM inside the file: no request and no log may ever hold it. */
  privateKeyPem: string;
  /** What a request signed with the file is checked against. */
  publicKeyPem: string;
}

export function testGoogleKey(
  clientEmail = 'reader@example-project.iam.gserviceaccount.com',
  overrides: Record<string, unknown> = {},
): TestGoogleKey {
  const { privateKeyPem, publicKeyPem } = generateRsaKeyPairPem();
  const file = JSON.stringify(
    {
      type: 'service_account',
      project_id: 'example-project',
      private_key_id: 'testkeyid0001',
      private_key: privateKeyPem,
      client_email: clientEmail,
      client_id: '100000000000000000001',
      auth_uri: 'https://accounts.google.com/o/oauth2/auth',
      token_uri: 'https://oauth2.googleapis.com/token',
      universe_domain: 'googleapis.com',
      ...overrides,
    },
    null,
    2,
  );
  return { file, clientEmail, privateKeyPem, publicKeyPem };
}
