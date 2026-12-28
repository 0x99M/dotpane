// TEST-PLAN §3.31 (DK): the one-time codes the operator desk asks for (SEC-36), against the
// published test values of RFC 6238 (appendix B, SHA-1) and RFC 4648 (§10, base32).
import { describe, expect, it } from 'vitest';

import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  totpCode,
  totpStep,
  totpUri,
  verifyTotp,
} from './totp.ts';

const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii');

describe('one-time codes (SEC-36)', () => {
  it('TC-DK-001 makes the codes of RFC 6238, takes one only near its own time, and never a malformed one', () => {
    // RFC 6238 appendix B gives eight digits; an authenticator shows the last six.
    const published: [number, string][] = [
      [59, '287082'],
      [1111111109, '081804'],
      [1111111111, '050471'],
      [1234567890, '005924'],
      [2000000000, '279037'],
      [20000000000, '353130'],
    ];
    for (const [seconds, code] of published)
      expect(totpCode(RFC_SECRET, totpStep(seconds * 1000)), String(seconds)).toBe(code);

    const now = 1234567890_000;
    const step = totpStep(now);
    expect(verifyTotp(RFC_SECRET, '005924', now)).toBe(step);
    // The step before and the one after are taken (clocks differ a little); two away is not.
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), now)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), now)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 2), now)).toBeUndefined();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 2), now)).toBeUndefined();
    // Another secret's code, and anything that is not six digits.
    expect(verifyTotp(Buffer.from('another-secret-of-20', 'ascii'), '005924', now)).toBeUndefined();
    for (const bad of ['', '00592', '0059244', '00592a', ' 005924', '٠٠٥٩٢٤'])
      expect(verifyTotp(RFC_SECRET, bad, now), bad).toBeUndefined();
  });

  it('TC-DK-002 reads and writes base32 as authenticator apps do, and makes a secret of 160 bits', () => {
    const published: [string, string][] = [
      ['f', 'MY'],
      ['fo', 'MZXQ'],
      ['foo', 'MZXW6'],
      ['foob', 'MZXW6YQ'],
      ['fooba', 'MZXW6YTB'],
      ['foobar', 'MZXW6YTBOI'],
    ];
    for (const [text, encoded] of published) {
      expect(base32Encode(Buffer.from(text, 'ascii'))).toBe(encoded);
      expect(base32Decode(encoded)?.toString('ascii')).toBe(text);
    }
    // As a person types it: lower case, in groups, with padding.
    expect(base32Decode('mzxw 6ytb oi======')?.toString('ascii')).toBe('foobar');
    for (const bad of ['', '   ', 'MZXW6YTB0I', 'MZXW-6YTB', 'é'])
      expect(base32Decode(bad), bad).toBeUndefined();

    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(secret)).toHaveLength(20);
    expect(generateTotpSecret()).not.toBe(secret);
    expect(totpUri('Dotpane desk', 'you@example.com', secret)).toBe(
      `otpauth://totp/Dotpane%20desk:you%40example.com?secret=${secret}&issuer=Dotpane%20desk&algorithm=SHA1&digits=6&period=30`,
    );
  });
});
