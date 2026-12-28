// TEST-PLAN §3.1 (TC-NG-001…055, except TC-NG-054, which lives with the pattern validator in
// @dotpane/shared). Written before the implementation (TASKS T-04, TESTING §1.4). SEC-01.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  NetGuardError,
  assertPublicAddresses,
  classifyIp,
  describeUrlReason,
  isHostAllowed,
  isPublicSuffix,
  normalizeHost,
  parseAllowedUrl,
} from './index.ts';

function expectBlocked(address: string) {
  expect(classifyIp(address), address).not.toBe('public');
  expect(() => {
    assertPublicAddresses([address]);
  }, address).toThrow(expect.objectContaining({ code: 'PROXY_BLOCKED_ADDRESS' }) as Error);
}

function expectPublic(address: string) {
  expect(classifyIp(address), address).toBe('public');
  expect(() => {
    assertPublicAddresses([address]);
  }).not.toThrow();
}

function urlError(input: string): string | null {
  try {
    parseAllowedUrl(input);
    return null;
  } catch (e) {
    expect(e).toBeInstanceOf(NetGuardError);
    return (e as NetGuardError).code;
  }
}

describe('IPv4 blocked ranges (SEC-01)', () => {
  it.each([
    ['TC-NG-001', '0.0.0.0/8', ['0.0.0.0', '0.128.0.0', '0.255.255.255']],
    ['TC-NG-002', '10.0.0.0/8', ['10.0.0.0', '10.128.0.0', '10.255.255.255']],
    ['TC-NG-003', '100.64.0.0/10', ['100.64.0.0', '100.96.0.0', '100.127.255.255']],
    ['TC-NG-004', '127.0.0.0/8', ['127.0.0.0', '127.0.0.1', '127.128.0.0', '127.255.255.255']],
    ['TC-NG-005', '169.254.0.0/16', ['169.254.0.0', '169.254.169.254', '169.254.255.255']],
    ['TC-NG-006', '172.16.0.0/12', ['172.16.0.0', '172.24.0.0', '172.31.255.255']],
    ['TC-NG-007', '192.0.0.0/24', ['192.0.0.0', '192.0.0.128', '192.0.0.255']],
    ['TC-NG-008', '192.0.2.0/24', ['192.0.2.0', '192.0.2.128', '192.0.2.255']],
    ['TC-NG-009', '192.88.99.0/24', ['192.88.99.0', '192.88.99.128', '192.88.99.255']],
    ['TC-NG-010', '192.168.0.0/16', ['192.168.0.0', '192.168.128.0', '192.168.255.255']],
    ['TC-NG-011', '198.18.0.0/15', ['198.18.0.0', '198.19.0.0', '198.19.255.255']],
    ['TC-NG-012', '198.51.100.0/24', ['198.51.100.0', '198.51.100.128', '198.51.100.255']],
    ['TC-NG-013', '203.0.113.0/24', ['203.0.113.0', '203.0.113.128', '203.0.113.255']],
    ['TC-NG-014', '224.0.0.0/4', ['224.0.0.0', '232.0.0.0', '239.255.255.255']],
    ['TC-NG-015', '240.0.0.0/4', ['240.0.0.0', '248.0.0.0', '255.255.255.254']],
    ['TC-NG-016', '255.255.255.255/32', ['255.255.255.255']],
  ])('%s %s is blocked', (_id, _range, addresses) => {
    for (const a of addresses) expectBlocked(a);
  });

  it('TC-NG-017 range neighbours are public (no over-blocking)', () => {
    for (const a of [
      '9.255.255.255',
      '11.0.0.0',
      '100.63.255.255',
      '100.128.0.0',
      '172.15.255.255',
      '172.32.0.0',
      '192.167.255.255',
      '192.169.0.0',
      '198.17.255.255',
      '198.20.0.0',
      '223.255.255.255',
      '8.8.8.8',
      '1.1.1.1',
    ]) {
      expectPublic(a);
    }
  });
});

describe('IPv6 blocked ranges (SEC-01)', () => {
  it.each([
    ['TC-NG-018', '::/128', ['::']],
    ['TC-NG-019', '::1/128', ['::1']],
    ['TC-NG-020', '::ffff:0:0/96', ['::ffff:0.0.0.0', '::ffff:7f00:1', '::ffff:255.255.255.255']],
    ['TC-NG-021', '::/96', ['::0.0.0.2', '::127.0.0.1', '::255.255.255.255']],
    ['TC-NG-022', '64:ff9b::/96', ['64:ff9b::', '64:ff9b::10.0.0.1', '64:ff9b::ffff:ffff']],
    [
      'TC-NG-023',
      '64:ff9b:1::/48',
      ['64:ff9b:1::', '64:ff9b:1:8000::', '64:ff9b:1:ffff:ffff:ffff:ffff:ffff'],
    ],
    ['TC-NG-024', '100::/64', ['100::', '100::8000:0:0:0', '100::ffff:ffff:ffff:ffff']],
    ['TC-NG-025', '2001::/32', ['2001::', '2001:0:8000::', '2001:0:ffff:ffff:ffff:ffff:ffff:ffff']],
    [
      'TC-NG-026',
      '2001:db8::/32',
      ['2001:db8::', '2001:db8:8000::', '2001:db8:ffff:ffff:ffff:ffff:ffff:ffff'],
    ],
    [
      'TC-NG-027',
      '2002::/16',
      ['2002::', '2002:0a00:0001::', '2002:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
    ],
    ['TC-NG-028', 'fc00::/7', ['fc00::', 'fd00::', 'fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff']],
    ['TC-NG-029', 'fe80::/10', ['fe80::', 'fea0::', 'febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff']],
    ['TC-NG-030', 'fec0::/10', ['fec0::', 'fee0::', 'feff:ffff:ffff:ffff:ffff:ffff:ffff:ffff']],
    ['TC-NG-031', 'ff00::/8', ['ff00::', 'ff80::', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff']],
  ])('%s %s is blocked', (_id, _range, addresses) => {
    for (const a of addresses) expectBlocked(a);
  });

  it('TC-NG-032 public IPv6 controls are public', () => {
    for (const a of [
      '2606:4700:4700::1111',
      '2001:4860:4860::8888',
      '2a03:2880:f12f:83:face:b00c:0:25de',
    ])
      expectPublic(a);
  });
});

describe('embedded IPv4 (SEC-01, OQ-42: these prefixes are blocked even with a public IPv4)', () => {
  it('TC-NG-033 IPv4-mapped', () => {
    for (const a of [
      '::ffff:10.0.0.1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:8.8.8.8',
    ])
      expectBlocked(a);
    expect(classifyIp('::ffff:10.0.0.1')).toContain('private');
    expect(classifyIp('::ffff:169.254.169.254')).toContain('linkLocal');
  });

  it('TC-NG-034 IPv4-compatible', () => {
    for (const a of ['::10.0.0.1', '::127.0.0.1', '::8.8.8.8']) expectBlocked(a);
  });

  it('TC-NG-035 NAT64', () => {
    for (const a of ['64:ff9b::10.0.0.1', '64:ff9b::127.0.0.1', '64:ff9b::8.8.8.8'])
      expectBlocked(a);
    expect(classifyIp('64:ff9b::127.0.0.1')).toContain('loopback');
  });

  it('TC-NG-036 6to4', () => {
    for (const a of ['2002:0a00:0001::1', '2002:7f00:0001::1', '2002:0808:0808::1'])
      expectBlocked(a);
    expect(classifyIp('2002:0a00:0001::1')).toContain('private');
  });
});

describe('assertPublicAddresses (SEC-01)', () => {
  it('TC-NG-037 checks every address in the list', () => {
    expect(() => {
      assertPublicAddresses(['8.8.8.8', '10.0.0.1']);
    }).toThrow(
      expect.objectContaining({ code: 'PROXY_BLOCKED_ADDRESS', address: '10.0.0.1' }) as Error,
    );
    expect(() => {
      assertPublicAddresses(['2606:4700::1', '::1']);
    }).toThrow(expect.objectContaining({ code: 'PROXY_BLOCKED_ADDRESS' }) as Error);
    expect(() => {
      assertPublicAddresses(['8.8.8.8', '1.1.1.1']);
    }).not.toThrow();
    expect(() => {
      assertPublicAddresses([]);
    }).toThrow(expect.objectContaining({ code: 'PROXY_DNS_FAILED' }) as Error);
  });

  it('TC-NG-038 zone ids and malformed input are never public and never throw unexpectedly', () => {
    for (const a of [
      'fe80::1%eth0',
      '1.2.3',
      '256.1.1.1',
      '',
      'not-an-ip',
      '0x7f000001',
      '127.1',
      '1.2.3.4.5',
    ]) {
      expect(classifyIp(a), a).not.toBe('public');
      expect(() => {
        assertPublicAddresses([a]);
      }).toThrow(NetGuardError);
    }
  });
});

describe('parseAllowedUrl: hostnames (SEC-01)', () => {
  it.each([
    'https://localhost/',
    'https://LOCALHOST/',
    'https://localhost./',
    'https://LOCALHOST./',
    'https://a.localhost/',
  ])('TC-NG-039 rejects %s', (url) => {
    expect(urlError(url)).toBe('PROXY_URL_INVALID');
  });

  it('TC-NG-040 normalises a trailing dot consistently', () => {
    const r = parseAllowedUrl('https://api.github.com./x');
    expect(r.host).toBe('api.github.com');
    expect(r.url.hostname).toBe('api.github.com');
    expect(isHostAllowed(r.host, ['api.github.com'])).toBe(true);
  });

  it.each([
    'x.railway.internal',
    'api.railway.internal',
    'foo.internal',
    'printer.local',
    'svc.LOCAL.',
    'a.test',
    'a.example',
    'a.invalid',
  ])('TC-NG-041 rejects internal suffix %s', (host) => {
    expect(urlError(`https://${host}/`)).toBe('PROXY_URL_INVALID');
  });

  it('TC-NG-042 normalises IDNs to punycode; homographs do not match the real host', () => {
    expect(parseAllowedUrl('https://müller.de/').host).toBe('xn--mller-kva.de');
    const homograph = parseAllowedUrl('https://аpple.com/').host; // Cyrillic а
    expect(homograph).toMatch(/^xn--/);
    expect(isHostAllowed(homograph, ['apple.com'])).toBe(false);
  });

  it('TC-NG-043 normalises unicode dots and full-width characters before checking', () => {
    expect(parseAllowedUrl('https://api。github。com/').host).toBe('api.github.com');
    expect(parseAllowedUrl('https://ａｐｉ.github.com/').host).toBe('api.github.com');
  });
});

describe('parseAllowedUrl: URL structure (SEC-01, FR-07.1)', () => {
  it.each([
    'https://a@b.com/',
    'https://a:b@b.com/',
    'https://evil.com@api.github.com/',
    'https://api.github.com@evil.com/',
    'https://:@b.com/',
    // No "//": WHATWG still parses these as https://a@b.com/ (caught by the URL's own userinfo check).
    'https:a@b.com',
    'https:/a@b.com/',
  ])('TC-NG-044 rejects userinfo in %s', (url) => {
    expect(urlError(url)).toBe('PROXY_URL_INVALID');
  });

  it.each([
    'http://api.github.com/',
    'ftp://api.github.com/',
    'file:///etc/passwd',
    'data:text/plain,hi',
    'javascript:alert(1)',
    'gopher://api.github.com/',
    'ws://api.github.com/',
    'wss://api.github.com/',
    'blob:https://api.github.com/x',
  ])('TC-NG-045 rejects scheme %s', (url) => {
    expect(urlError(url)).toBe('PROXY_URL_INVALID');
  });

  it('TC-NG-045 accepts an uppercase HTTPS scheme', () => {
    expect(parseAllowedUrl('HTTPS://api.github.com/').url.protocol).toBe('https:');
  });

  it('TC-NG-046 ports: 443 (any spelling) accepted, anything else rejected', () => {
    expect(parseAllowedUrl('https://api.github.com:443/').url.port).toBe('');
    expect(parseAllowedUrl('https://api.github.com:0443/').url.port).toBe('');
    for (const p of ['8443', '80', '0', '65535', '99999']) {
      expect(urlError(`https://api.github.com:${p}/`), p).toBe('PROXY_URL_INVALID');
    }
  });

  it.each([
    '127.0.0.1',
    '2130706433',
    '0x7f000001',
    '0177.0.0.1',
    '127.1',
    '0x7f.1',
    '[::1]',
    '[::ffff:127.0.0.1]',
    '8.8.8.8',
    '[2606:4700::1]',
  ])('TC-NG-047 rejects IP literal %s', (host) => {
    expect(urlError(`https://${host}/`)).toBe('PROXY_URL_INVALID');
  });

  it('TC-NG-048 limits the URL to 2048 characters', () => {
    const base = 'https://api.github.com/';
    expect(urlError(base + 'a'.repeat(2048 - base.length))).toBeNull();
    expect(urlError(base + 'a'.repeat(2049 - base.length))).toBe('PROXY_URL_INVALID');
  });

  it.each([
    '',
    '   ',
    'https://',
    'https:///p',
    'https:\\\\evil.com',
    'https://evil.com\\@api.github.com/',
    'https://api.git\thub.com/',
    'https://api.git\nhub.com/',
    'https://api.github.com\u0000/',
    'https://api.github.com%2f@evil.com/',
    ' https://api.github.com/',
  ])('TC-NG-049 rejects malformed or parser-confusing input %j', (url) => {
    expect(urlError(url)).toBe('PROXY_URL_INVALID');
  });

  it('TC-NG-050 normalizeHost is idempotent, lowercase and without a trailing dot', () => {
    fc.assert(
      fc.property(fc.domain(), fc.boolean(), fc.boolean(), (domain, upper, dot) => {
        const input = `${upper ? domain.toUpperCase() : domain}${dot ? '.' : ''}`;
        const once = normalizeHost(input);
        expect(normalizeHost(once)).toBe(once);
        expect(once).toBe(once.toLowerCase());
        expect(once.endsWith('.')).toBe(false);
      }),
      { numRuns: 500 },
    );
  });
});

describe('isHostAllowed (SEC-01, FR-07.1)', () => {
  it('TC-NG-051 exact match is case-insensitive', () => {
    expect(isHostAllowed('API.GitHub.com', ['api.github.com'])).toBe(true);
    expect(isHostAllowed('api.github.co', ['api.github.com'])).toBe(false);
  });

  it('TC-NG-052 a wildcard matches exactly one label', () => {
    expect(isHostAllowed('a.example.com', ['*.example.com'])).toBe(true);
    expect(isHostAllowed('A.EXAMPLE.COM', ['*.example.com'])).toBe(true);
  });

  it('TC-NG-053 wildcard limits', () => {
    for (const host of [
      'example.com',
      'a.b.example.com',
      'aexample.com',
      'a.example.com.evil.com',
    ]) {
      expect(isHostAllowed(host, ['*.example.com']), host).toBe(false);
    }
  });

  it('TC-NG-055 an empty pattern list allows nothing', () => {
    expect(isHostAllowed('api.github.com', [])).toBe(false);
  });
});

describe('isPublicSuffix (OQ-46/56, injected into the manifest schema by the api)', () => {
  it('recognises ICANN and private public suffixes', () => {
    for (const d of ['com', 'co.uk', 'github.io']) expect(isPublicSuffix(d), d).toBe(true);
    for (const d of ['example.org', 'me.github.io', 'bbc.co.uk'])
      expect(isPublicSuffix(d), d).toBe(false);
  });
});

describe('errors are typed and safe to log', () => {
  it('carries a machine-readable reason and never the URL', () => {
    const secretUrl = 'https://dp_test_secret_value_7f3a9c2e@api.github.com/';
    let caught: unknown;
    try {
      parseAllowedUrl(secretUrl);
    } catch (e) {
      caught = e;
    }
    expect(caught).toMatchObject({
      name: 'NetGuardError',
      code: 'PROXY_URL_INVALID',
      reason: 'userinfo',
    });
    expect((caught as NetGuardError).message).not.toContain('dp_test_secret_value_7f3a9c2e');
  });

  it('describes reasons for API error details', () => {
    expect(describeUrlReason('host_blocked_suffix')).toMatch(/internal, local and reserved names/);
    expect(describeUrlReason('ip_literal')).toBe('ip literal');
    expect(describeUrlReason('host_nonsense')).toBe('host nonsense');
  });
});

describe('SEC-01 implementation rule: anything ipaddr.js does not call unicast is blocked', () => {
  it('blocks special-purpose ranges beyond the minimum matrix (second layer)', () => {
    // AS112 and AMT anycast (IPv4); benchmarking, ORCHIDv2, AMT and AS112 (IPv6).
    for (const a of [
      '192.31.196.1',
      '192.175.48.1',
      '192.52.193.1',
      '2001:2::1',
      '2001:20::1',
      '2001:3::1',
      '2620:4f:8000::1',
    ]) {
      expectBlocked(a);
    }
  });
});

describe('normalizeHost edge cases', () => {
  it('keeps (lowercased) input that is not a valid IDN', () => {
    expect(normalizeHost('XN--A.com')).toBe('xn--a.com');
  });

  it.each([
    'https://xn--a.com/',
    'https://xn--zz.com/',
    'https://xn--a-ecp.ru/',
    'https://api.xn--a.com/',
  ])('rejects invalid punycode %s on every Node version', (url) => {
    expect(urlError(url)).toBe('PROXY_URL_INVALID');
  });

  it.each([
    ['https://xn--mller-kva.de/', 'xn--mller-kva.de'],
    ['https://xn--ls8h.la/', 'xn--ls8h.la'],
  ])('accepts valid punycode %s', (url, host) => {
    expect(parseAllowedUrl(url).host).toBe(host);
  });
});
