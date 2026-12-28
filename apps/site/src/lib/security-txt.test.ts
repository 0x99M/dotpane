// LR-06: dotpane.com/.well-known/security.txt (RFC 9116) names where to report a vulnerability.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const text = readFileSync(
  new URL('../../public/.well-known/security.txt', import.meta.url),
  'utf8',
);
const field = (name: string) => new RegExp(`^${name}: (.+)$`, 'mu').exec(text)?.[1];

describe('security.txt (LR-06)', () => {
  it('has a contact, the canonical address and an expiry within a year from now', () => {
    expect(field('Contact')).toBe('mailto:security@dotpane.com');
    expect(field('Canonical')).toBe('https://dotpane.com/.well-known/security.txt');
    const expires = Date.parse(field('Expires') ?? '');
    // RFC 9116 asks for less than a year; renew the date before it passes.
    expect(expires).toBeGreaterThan(Date.now());
    expect(expires - Date.now()).toBeLessThanOrEqual(366 * 86_400_000);
  });
});
