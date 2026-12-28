// Paddle webhook signatures (OQ-83, developer.paddle.com/webhooks/signature-verification):
// `Paddle-Signature: ts=<unix seconds>;h1=<hex HMAC-SHA256 of "<ts>:<raw body>">`, keyed with the
// notification destination's secret as-is. During a secret rotation Paddle sends more than one
// h1; any match is accepted. The timestamp must be within the tolerance either side of now.
import { hmacVerify } from '@dotpane/crypto';

const HEX_SHA256 = /^[0-9a-f]{64}$/;

export function verifyPaddleSignature(
  header: string | string[] | undefined,
  rawBody: Buffer,
  secret: string,
  now: Date,
  toleranceSeconds: number,
): boolean {
  if (typeof header !== 'string' || header.length > 1024) return false;
  let ts: string | undefined;
  const signatures: string[] = [];
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) return false;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === 'ts') {
      if (ts !== undefined) return false;
      ts = value;
    } else if (key === 'h1') signatures.push(value.toLowerCase());
  }
  if (ts === undefined || !/^\d{1,12}$/.test(ts) || signatures.length === 0) return false;
  if (Math.abs(now.getTime() / 1000 - Number(ts)) > toleranceSeconds) return false;

  const key = Buffer.from(secret, 'utf8'); // the secret is used as-is, not decoded
  const signed = Buffer.concat([Buffer.from(`${ts}:`, 'utf8'), rawBody]);
  return signatures.some((s) => HEX_SHA256.test(s) && hmacVerify(key, signed, s));
}
