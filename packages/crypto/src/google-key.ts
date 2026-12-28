// A Google service account's key file, and the one thing made from it: a request for a token,
// signed with its private key (RFC 7523, RS256). FR-07.10, SEC-34. Kept here because only this
// package may use Node's crypto (TDD §3, TC-STA-005). Nothing here sends anything anywhere.
import {
  createPrivateKey,
  createPublicKey,
  createSign,
  createVerify,
  generateKeyPairSync,
  type KeyObject,
} from 'node:crypto';

export interface GoogleServiceAccount {
  clientEmail: string;
  privateKey: KeyObject;
  keyId: string | undefined;
}

const EMAIL = /^[^\s@]+@[a-z0-9.-]+$/u;

/** The parts of a key file that signing needs, or undefined when the value is not one. */
export function parseGoogleServiceAccount(value: string): GoogleServiceAccount | undefined {
  let file: unknown;
  try {
    file = JSON.parse(value);
  } catch {
    return undefined;
  }
  if (typeof file !== 'object' || file === null || Array.isArray(file)) return undefined;
  const { type, client_email, private_key, private_key_id } = file as Record<string, unknown>;
  if (type !== 'service_account') return undefined;
  if (typeof client_email !== 'string' || client_email.length > 320 || !EMAIL.test(client_email))
    return undefined;
  if (typeof private_key !== 'string' || private_key === '') return undefined;
  if (
    private_key_id !== undefined &&
    (typeof private_key_id !== 'string' || private_key_id.length > 256)
  )
    return undefined;
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey(private_key);
  } catch {
    return undefined;
  }
  if (privateKey.asymmetricKeyType !== 'rsa') return undefined;
  return { clientEmail: client_email, privateKey, keyId: private_key_id };
}

const b64url = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

/** A JWT of `claims`, signed RS256 with the account's key; its key id goes in the header. */
export function signJwtRs256(
  account: Pick<GoogleServiceAccount, 'privateKey' | 'keyId'>,
  claims: Readonly<Record<string, unknown>>,
): string {
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    ...(account.keyId === undefined ? {} : { kid: account.keyId }),
  };
  const unsigned = `${b64url(header)}.${b64url(claims)}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(account.privateKey);
  return `${unsigned}.${signature.toString('base64url')}`;
}

/** True when `jwt` is three parts whose RS256 signature `publicKeyPem` verifies. */
export function verifyJwtRs256(jwt: string, publicKeyPem: string): boolean {
  const [header, claims, signature, ...rest] = jwt.split('.');
  if (header === undefined || claims === undefined || signature === undefined || rest.length > 0)
    return false;
  try {
    return createVerify('RSA-SHA256')
      .update(`${header}.${claims}`)
      .verify(createPublicKey(publicKeyPem), Buffer.from(signature, 'base64url'));
  } catch {
    return false;
  }
}

/** A new RSA key pair as PEM text: what tests build a throwaway key file around. */
export function generateRsaKeyPairPem(): { privateKeyPem: string; publicKeyPem: string } {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}
