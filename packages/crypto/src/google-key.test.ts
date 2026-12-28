// FR-07.10, SEC-34: what a Google key file is, and the request signed with it. How the api uses
// them is in apps/api/src/proxy/google-token.test.ts.
import { describe, expect, it } from 'vitest';

import {
  generateRsaKeyPairPem,
  parseGoogleServiceAccount,
  signJwtRs256,
  verifyJwtRs256,
} from './google-key.ts';

const pair = generateRsaKeyPairPem();
const file = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'service_account',
    private_key_id: 'kid-1',
    private_key: pair.privateKeyPem,
    client_email: 'reader@example-project.iam.gserviceaccount.com',
    ...over,
  });

describe('TC-CR-023 a Google service account’s key file (FR-07.10, SEC-34)', () => {
  it('TC-CR-023 a file with an RSA key parses, with or without a key id', () => {
    const account = parseGoogleServiceAccount(file());
    expect(account?.clientEmail).toBe('reader@example-project.iam.gserviceaccount.com');
    expect(account?.keyId).toBe('kid-1');
    expect(account?.privateKey.asymmetricKeyType).toBe('rsa');
    expect(parseGoogleServiceAccount(file({ private_key_id: undefined }))?.keyId).toBeUndefined();
  });

  it.each([
    ['not JSON', '{'],
    ['a plain key', 'dp_test_secret_value_7f3a9c2e'],
    ['a list', '[]'],
    ['null', 'null'],
    ['a number', '7'],
    ['another kind of credential', file({ type: 'authorized_user' })],
    ['no email', file({ client_email: undefined })],
    ['an email with no @', file({ client_email: 'reader' })],
    ['an email with a space', file({ client_email: 'a b@example.com' })],
    ['an email too long', file({ client_email: `${'a'.repeat(320)}@example.com` })],
    ['no key', file({ private_key: undefined })],
    ['an empty key', file({ private_key: '' })],
    ['a key that is not one', file({ private_key: 'not a key' })],
    ['a key id that is not text', file({ private_key_id: 7 })],
    ['a key id too long', file({ private_key_id: 'k'.repeat(257) })],
  ])('TC-CR-023 %s is not a key file', (_, value) => {
    expect(parseGoogleServiceAccount(value)).toBeUndefined();
  });

  it('TC-CR-023 a key that is not RSA is refused', async () => {
    const { privateKey } = await globalThis.crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify'],
    );
    const der = Buffer.from(await globalThis.crypto.subtle.exportKey('pkcs8', privateKey));
    const pem = `-----BEGIN PRIVATE KEY-----\n${der.toString('base64')}\n-----END PRIVATE KEY-----\n`;
    expect(parseGoogleServiceAccount(file({ private_key: pem }))).toBeUndefined();
  });

  it('TC-CR-023 a signed request verifies with the file’s public key and no other', () => {
    const account = parseGoogleServiceAccount(file());
    if (account === undefined) throw new Error('the test key did not parse');
    const jwt = signJwtRs256(account, { iss: account.clientEmail, n: 1 });
    const [header = '', claims = ''] = jwt.split('.');
    expect(JSON.parse(Buffer.from(header, 'base64url').toString('utf8'))).toEqual({
      alg: 'RS256',
      typ: 'JWT',
      kid: 'kid-1',
    });
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString('utf8'))).toEqual({
      iss: account.clientEmail,
      n: 1,
    });
    expect(verifyJwtRs256(jwt, pair.publicKeyPem)).toBe(true);
    expect(verifyJwtRs256(jwt, generateRsaKeyPairPem().publicKeyPem)).toBe(false);
    // A changed claim, a missing or extra part, and a key that is not one all fail.
    const changed = Buffer.from(JSON.stringify({ iss: 'other', n: 1 })).toString('base64url');
    expect(verifyJwtRs256(jwt.replace(claims, changed), pair.publicKeyPem)).toBe(false);
    expect(verifyJwtRs256(`${header}.${claims}`, pair.publicKeyPem)).toBe(false);
    expect(verifyJwtRs256(`${jwt}.x`, pair.publicKeyPem)).toBe(false);
    expect(verifyJwtRs256(jwt, 'not a key')).toBe(false);
    // Without a key id the header has none; nothing of the private key is in the request.
    const bare = signJwtRs256({ privateKey: account.privateKey, keyId: undefined }, {});
    expect(JSON.parse(Buffer.from(bare.split('.')[0] ?? '', 'base64url').toString('utf8'))).toEqual(
      { alg: 'RS256', typ: 'JWT' },
    );
    expect(jwt).not.toContain(pair.privateKeyPem.split('\n')[2]);
  });
});
