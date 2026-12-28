import { describe, expect, it } from 'vitest';

import { type HostPatternError, hostPatternError } from './hosts.ts';

const wild = { allowWildcard: true };
const exact = { allowWildcard: false };
const label64 = 'a'.repeat(64);
const host254 = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(59)}.io`;

describe('TC-NG-054 host pattern validator (SEC-01, TDD §7, OQ-46)', () => {
  it.each<[string, HostPatternError]>([
    ['*', 'wildcard_position'],
    ['*.com', 'wildcard_too_broad'],
    ['a.*.com', 'wildcard_position'],
    ['**.a.com', 'wildcard_position'],
    ['*a.com', 'wildcard_position'],
    ['*.*.a.com', 'wildcard_position'],
    ['1.2.3.4', 'ip_address'],
    ['2130706433', 'ip_address'],
    ['a.com:443', 'port'],
    ['[::1]', 'port'],
    ['a.com/x', 'path'],
    ['A.com', 'uppercase'],
    ['x.internal', 'blocked_suffix'],
    ['api.railway.internal', 'blocked_suffix'],
    ['x.local', 'blocked_suffix'],
    ['a.localhost', 'blocked_suffix'],
    ['x.test', 'blocked_suffix'],
    ['x.example', 'blocked_suffix'],
    ['x.invalid', 'blocked_suffix'],
    ['*.internal', 'blocked_suffix'],
    ['localhost', 'blocked_suffix'],
    ['intranet', 'single_label'],
    [host254, 'too_long'],
    [`${label64}.com`, 'label_too_long'],
    ['', 'empty'],
    ['a..com', 'empty_label'],
    ['a.com.', 'empty_label'],
    ['.a.com', 'empty_label'],
    ['-a.com', 'label_hyphen'],
    ['a-.com', 'label_hyphen'],
    ['a.123', 'numeric_tld'],
    ['a_b.com', 'invalid_characters'],
    ['müller.de', 'invalid_characters'],
    ['a com.org', 'invalid_characters'],
  ])('TC-NG-054 rejects %j as %s', (pattern, expected) => {
    expect(hostPatternError(pattern, wild)).toBe(expected);
  });

  it.each([
    'api.github.com',
    'a-b.c-d.io',
    'xn--mller-kva.de',
    '*.example.org',
    '*.wild.mock.dotpane.com',
    'x.co.uk',
  ])('TC-NG-054 accepts %j', (pattern) => {
    expect(hostPatternError(pattern, wild)).toBeNull();
  });

  it('TC-NG-054 rejects any wildcard where wildcards are not allowed (secret allowedHosts)', () => {
    expect(hostPatternError('*.example.org', exact)).toBe('wildcard_not_allowed');
    expect(hostPatternError('api.example.org', exact)).toBeNull();
  });

  it('TC-NG-054 rejects wildcards over a public suffix via the injected check', () => {
    const isPublicSuffix = (d: string) => ['co.uk', 'github.io'].includes(d);
    expect(hostPatternError('*.co.uk', { ...wild, isPublicSuffix })).toBe('wildcard_too_broad');
    expect(hostPatternError('*.github.io', { ...wild, isPublicSuffix })).toBe('wildcard_too_broad');
    expect(hostPatternError('*.me.github.io', { ...wild, isPublicSuffix })).toBeNull();
  });
});
