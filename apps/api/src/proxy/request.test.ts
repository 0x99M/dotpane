import { REDACTED } from '@dotpane/crypto';
import { type EgressResponse, GOOGLE_SCOPES, PROXY, type ProxyRequest } from '@dotpane/shared';
import { describe, expect, it } from 'vitest';

import { TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import { AppError } from '../http/problem.ts';
import {
  cacheKey,
  filledBytesAtMost,
  googleUseKey,
  isTextType,
  parseTemplatedUrl,
  referencedSlots,
  shapeResponse,
  substitute,
  templatedBody,
  templatedHeaders,
} from './request.ts';

const HOST = 'upstream.mock.dotpane.com';
const values = (entries: Record<string, string>) => new Map(Object.entries(entries));

function fail(fn: () => unknown): AppError {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error('expected an AppError');
}

const inner = (over: Partial<ProxyRequest['request']> = {}): ProxyRequest['request'] => ({
  method: 'POST',
  url: `https://${HOST}/`,
  headers: [],
  body: null,
  bodyEncoding: 'text',
  cache: 0,
  ...over,
});

/** The longest a secret may be in these tests (LR-49: what each placeholder counts as). */
const MAX_VALUE = 64;

describe('parseTemplatedUrl', () => {
  it('keeps placeholders in the template and percent-encodes values in path and query', () => {
    const url = parseTemplatedUrl(
      `https://${HOST}/echo/{{secrets.TEST_TOKEN}}/x?k={{ secrets.OTHER }}&z=1#{{secrets.FRAG}}`,
    );
    expect(url.host).toBe(HOST);
    expect(url.template).toBe(
      `https://${HOST}/echo/{{secrets.TEST_TOKEN}}/x?k={{secrets.OTHER}}&z=1`,
    );
    expect(url.slots).toEqual(['TEST_TOKEN', 'OTHER']);
    expect(url.substitute(values({ TEST_TOKEN: 'a/b?c#d%e f', OTHER: 'q&r=s' }))).toBe(
      `https://${HOST}/echo/a%2Fb%3Fc%23d%25e%20f/x?k=q%26r%3Ds&z=1`,
    );
    expect(url.substitute(values({}))).toBe(`https://${HOST}/echo//x?k=&z=1`);
  });

  it('rejects placeholders in the scheme, userinfo, host or port, and bad URLs', () => {
    for (const raw of [
      'https://{{secrets.T}}.mock.dotpane.com/',
      `https://${HOST}:{{secrets.T}}/`,
      `https://{{secrets.T}}@${HOST}/`,
      `{{secrets.T}}://${HOST}/`,
      `http://${HOST}/`,
      `https://${HOST}:8443/`,
      'https://10.0.0.1/',
      `https://u:p@${HOST}/`,
      'https://localhost/',
    ]) {
      const e = fail(() => parseTemplatedUrl(raw));
      expect([e.status, e.code], raw).toEqual([400, 'PROXY_URL_INVALID']);
    }
  });
});

describe('templatedHeaders', () => {
  it('drops forbidden headers and lowercases names', () => {
    const out = templatedHeaders([
      ['Authorization', 'Bearer {{secrets.T}}'],
      ...[
        'host',
        'cookie',
        'connection',
        'content-length',
        'transfer-encoding',
        'proxy-authorization',
        'forwarded',
        'x-forwarded-for',
        'x-real-ip',
        'x-dotpane-sig',
        'keep-alive',
      ].map((h): [string, string] => [h, 'x']),
    ]);
    expect(out).toEqual([['authorization', 'Bearer {{secrets.T}}']]);
  });

  it('refuses placeholders in names, bad names or values, too many, too large', () => {
    const cases: ProxyRequest['request']['headers'][] = [
      [['x-{{secrets.T}}', 'v']],
      [['bad name', 'v']],
      [['x-a', 'line\r\nbreak']],
      Array.from({ length: PROXY.maxHeaders + 1 }, (_, i): [string, string] => [
        `x-${String(i)}`,
        'v',
      ]),
      [['x-big', 'v'.repeat(PROXY.maxTemplatedHeaderBytes)]],
    ];
    for (const headers of cases) {
      const e = fail(() => templatedHeaders(headers));
      expect([e.status, e.code]).toEqual([400, 'VALIDATION_FAILED']);
    }
  });
});

describe('templatedBody', () => {
  it('accepts text and base64 within the limit', () => {
    expect(templatedBody(inner(), 10)).toEqual({ bytes: null, text: null });
    expect(templatedBody(inner({ body: 'héllo' }), 10).bytes?.toString()).toBe('héllo');
    const b64 = templatedBody(inner({ body: 'AAEC', bodyEncoding: 'base64' }), 10);
    expect([b64.bytes, b64.text]).toEqual([Buffer.from([0, 1, 2]), null]);
  });

  it('refuses bodies on GET/HEAD, invalid base64 and oversized bodies', () => {
    expect(fail(() => templatedBody(inner({ method: 'GET', body: 'x' }), 10)).code).toBe(
      'VALIDATION_FAILED',
    );
    expect(fail(() => templatedBody(inner({ body: 'a*b', bodyEncoding: 'base64' }), 10)).code).toBe(
      'VALIDATION_FAILED',
    );
    const big = fail(() => templatedBody(inner({ body: 'x'.repeat(11) }), 10));
    expect([big.status, big.code]).toEqual([413, 'PROXY_REQUEST_TOO_LARGE']);
  });
});

describe('placeholders and substitution', () => {
  const url = parseTemplatedUrl(`https://${HOST}/p/{{secrets.A}}`);

  it('collects slots from URL, headers and text bodies; flags malformed ones (OQ-10)', () => {
    const body = templatedBody(inner({ body: '{"t":"{{secrets.C}}"}' }), 100);
    const refs = referencedSlots(url.template, url, [['x', '{{secrets.B}} {{secrets.A}}']], body);
    // LR-64: where each goes too: A in the address and a header, C in the body, B in a header.
    expect(refs).toEqual({
      slots: ['A', 'B', 'C'],
      malformed: false,
      outsideHeaders: ['A', 'C'],
      headerUses: new Map([
        ['B', 1],
        ['A', 1],
      ]),
      direct: ['A', 'B', 'C'],
      google: [],
    });
    for (const bad of ['{{secrets.lower}}', '{{secrets.}}', '{{ secrets.1ABC }}', '{{secrets.A}'])
      expect(referencedSlots(url.template, url, [['x', bad]], body).malformed, bad).toBe(true);
    const binary = templatedBody(
      inner({ body: Buffer.from('{{secrets.Z}}').toString('base64'), bodyEncoding: 'base64' }),
      100,
    );
    expect(referencedSlots(url.template, url, [], binary).slots).toEqual(['A']);
  });

  it('substitutes raw values in headers and text bodies, leaves binary bodies alone', () => {
    const text = templatedBody(inner({ body: 'a={{ secrets.A }}' }), 100);
    const out = substitute(
      url,
      [['authorization', 'Bearer {{secrets.A}}']],
      text,
      values({ A: 'v/1' }),
      100,
      MAX_VALUE,
    );
    expect(out).toEqual({
      url: `https://${HOST}/p/v%2F1`,
      headers: [['authorization', 'Bearer v/1']],
      body: Buffer.from('a=v/1'),
      credentials: [],
    });
    const raw = Buffer.from('{{secrets.A}}');
    const binary = { bytes: raw, text: null };
    expect(substitute(url, [], binary, values({ A: 'v' }), 100, MAX_VALUE).body).toBe(raw);
    expect(
      substitute(url, [], { bytes: null, text: null }, values({}), 100, MAX_VALUE).body,
    ).toBeNull();
    expect(
      substitute(url, [['x', '[{{secrets.A}}]']], text, values({}), 100, MAX_VALUE).headers,
    ).toEqual([['x', '[]']]);
  });

  it('refuses values that break headers or the limits after substitution', () => {
    const text = templatedBody(inner({ body: '{{secrets.A}}' }), 100);
    expect(
      fail(() =>
        substitute(url, [['x', '{{secrets.A}}']], text, values({ A: 'a\nb' }), 100, MAX_VALUE),
      ).code,
    ).toBe('VALIDATION_FAILED');
    const huge = 'v'.repeat(PROXY.maxSubstitutedHeaderBytes);
    expect(
      fail(() =>
        substitute(url, [['x', '{{secrets.A}}']], text, values({ A: huge }), 100, MAX_VALUE),
      ).code,
    ).toBe('VALIDATION_FAILED');
    expect(
      fail(() => substitute(url, [], text, values({ A: 'x'.repeat(101) }), 100, MAX_VALUE)).code,
    ).toBe('PROXY_REQUEST_TOO_LARGE');
  });
});

describe('TC-PX-076 whether a request fits never depends on how long a key is (LR-49, SEC-03)', () => {
  const url = parseTemplatedUrl(`https://${HOST}/p`);
  const outcome = (run: () => unknown) => {
    try {
      run();
      return 'sent';
    } catch (error) {
      return (error as AppError).code;
    }
  };

  it('the body: each key counts as the longest a key may be, before any is put in', () => {
    // 40 bytes of text plus one placeholder: fits in 104 only if the key counts as at most 64.
    const body = templatedBody(inner({ body: `${'b'.repeat(40)}{{secrets.A}}` }), 1000);
    for (const limit of [103, 104]) {
      const outcomes = ['k', 'k'.repeat(30), 'k'.repeat(MAX_VALUE)].map((key) =>
        outcome(() => substitute(url, [], body, values({ A: key }), limit, MAX_VALUE)),
      );
      expect(new Set(outcomes).size, `limit ${String(limit)}`).toBe(1);
      expect(outcomes[0]).toBe(limit === 103 ? 'PROXY_REQUEST_TOO_LARGE' : 'sent');
    }
  });

  it('the headers: the same, with a Basic pair counted as two keys and a colon in base64', () => {
    const max = 8 * 1024;
    const basic = 4 * Math.ceil((2 * max + 1) / 3);
    const name = 'authorization';
    const template = 'Basic {{basic:U:P}}';
    const fixed = name.length + 'Basic '.length + basic;
    const padding = PROXY.maxSubstitutedHeaderBytes - fixed;
    for (const extra of [0, 1]) {
      const headers: [string, string][] = [
        [name, template],
        ['x', 'y'.repeat(padding - 1 + extra)],
      ];
      const outcomes = ['a', 'a'.repeat(max)].map((v) =>
        outcome(() =>
          substitute(url, headers, { bytes: null, text: null }, values({ U: v, P: v }), 100, max),
        ),
      );
      expect(new Set(outcomes).size, `extra ${String(extra)}`).toBe(1);
      expect(outcomes[0]).toBe(extra === 0 ? 'sent' : 'VALIDATION_FAILED');
    }
  });
});

describe('TC-PX-067 {{basic:USER:PASSWORD}} (FR-07.9)', () => {
  const url = parseTemplatedUrl(`https://${HOST}/rest/api/3/myself`);
  const none = { bytes: null, text: null };
  const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

  it('references both slots, in header values only', () => {
    const headers: [string, string][] = [['authorization', 'Basic {{basic:EMAIL:TOKEN}}']];
    expect(referencedSlots(url.template, url, headers, none)).toEqual({
      slots: ['EMAIL', 'TOKEN'],
      malformed: false,
      outsideHeaders: url.slots,
      headerUses: new Map([
        ['EMAIL', 1],
        ['TOKEN', 1],
      ]),
      direct: ['EMAIL', 'TOKEN'],
      google: [],
    });
    for (const bad of ['{{basic:email:TOKEN}}', '{{basic:EMAIL}}', '{{basic:EMAIL:TOKEN}'])
      expect(
        referencedSlots(url.template, url, [['authorization', bad]], none).malformed,
        bad,
      ).toBe(true);
    // In the URL or a text body it is refused, never sent as it is.
    const inUrl = parseTemplatedUrl(`https://${HOST}/?a={{basic:EMAIL:TOKEN}}`);
    expect(fail(() => referencedSlots(inUrl.template, inUrl, [], none)).code).toBe(
      'VALIDATION_FAILED',
    );
    const body = templatedBody(inner({ body: '{"a":"{{basic:EMAIL:TOKEN}}"}' }), 100);
    expect(fail(() => referencedSlots(url.template, url, [], body)).code).toBe('VALIDATION_FAILED');
  });

  it('fills in base64(user:password) and returns both forms for scrubbing', () => {
    const out = substitute(
      url,
      [
        ['authorization', 'Basic {{ basic:EMAIL:TOKEN }}'],
        ['x-token', '{{secrets.TOKEN}}'],
      ],
      none,
      values({ EMAIL: 'you@example.com', TOKEN: 'tok:en/1' }),
      100,
      MAX_VALUE,
    );
    const encoded = b64('you@example.com:tok:en/1');
    expect(out.headers).toEqual([
      ['authorization', `Basic ${encoded}`],
      ['x-token', 'tok:en/1'],
    ]);
    expect(out.credentials).toEqual(['you@example.com:tok:en/1', encoded]);
    // A secret whose value looks like a placeholder is never read as one.
    const nested = substitute(
      url,
      [['x', '{{secrets.A}} {{basic:B:C}}']],
      none,
      values({ A: '{{basic:B:C}}', B: 'u', C: 'p' }),
      100,
      MAX_VALUE,
    );
    expect(nested.headers).toEqual([['x', `{{basic:B:C}} ${b64('u:p')}`]]);
  });

  it('refuses a user part with a colon, without naming the value (RFC 7617)', () => {
    const e = fail(() =>
      substitute(
        url,
        [['authorization', 'Basic {{basic:EMAIL:TOKEN}}']],
        none,
        values({ EMAIL: 'a:secret-user', TOKEN: 't' }),
        100,
        MAX_VALUE,
      ),
    );
    expect(e.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify([e.message, e.detail, e.errors])).not.toContain('secret-user');
    expect(e.message).toContain('EMAIL');
  });
});

describe('cacheKey', () => {
  const at = new Date('2026-11-07T10:00:00Z');
  const bound = [{ slot: 'A', secretId: 's1', updatedAt: at }];
  it('is order-independent, secret-free and changes with the bound secret', () => {
    const key = cacheKey(
      'u1',
      'GET',
      'https://h/{{secrets.A}}',
      [
        ['b', '2'],
        ['a', '1'],
        ['a', '0'],
      ],
      bound,
    );
    expect(key).toMatch(/^cache:proxy:u1:[0-9a-f]{64}$/);
    expect(
      cacheKey(
        'u1',
        'GET',
        'https://h/{{secrets.A}}',
        [
          ['a', '0'],
          ['a', '1'],
          ['b', '2'],
        ],
        bound,
      ),
    ).toBe(key);
    expect(
      cacheKey(
        'u1',
        'GET',
        'https://h/{{secrets.A}}',
        [
          ['a', '0'],
          ['a', '1'],
          ['b', '2'],
        ],
        [{ slot: 'A', secretId: 's2', updatedAt: at }],
      ),
    ).not.toBe(key);
    expect(
      cacheKey(
        'u1',
        'GET',
        'https://h/{{secrets.A}}',
        [
          ['a', '0'],
          ['a', '1'],
          ['b', '2'],
        ],
        [{ slot: 'A', secretId: 's1', updatedAt: new Date(at.getTime() + 1) }],
      ),
    ).not.toBe(key);
    expect(cacheKey('u2', 'GET', 'https://h/{{secrets.A}}', [], [])).toMatch(/^cache:proxy:u2:/);
    expect(
      cacheKey(
        'u1',
        'GET',
        'x',
        [],
        [
          { slot: 'B', secretId: 'b', updatedAt: at },
          { slot: 'A', secretId: 'a', updatedAt: at },
        ],
      ),
    ).toBe(
      cacheKey(
        'u1',
        'GET',
        'x',
        [],
        [
          { slot: 'A', secretId: 'a', updatedAt: at },
          { slot: 'B', secretId: 'b', updatedAt: at },
        ],
      ),
    );
  });
});

describe('response shaping', () => {
  it('classifies text types', () => {
    for (const t of [
      'text/plain',
      'application/json; charset=utf-8',
      'application/ld+json',
      'application/xml',
      'application/javascript',
    ])
      expect(isTextType(t), t).toBe(true);
    for (const t of [undefined, 'application/octet-stream', 'image/png', 'application/pdf'])
      expect(isTextType(t), String(t)).toBe(false);
  });

  it('scrubs body and headers, keeps only allowlisted headers, encodes by type', () => {
    const res = (contentType: string, body: string): EgressResponse => ({
      status: 200,
      statusText: 'OK',
      headers: [
        ['Content-Type', contentType],
        ['set-cookie', 'a=b'],
        ['server', 'x'],
        ['X-RateLimit-Remaining', '5'],
        ['ratelimit-policy', '1;w=1'],
        ['location', `https://h/?v=${encodeURIComponent(TEST_SECRET)}`],
        ['etag', '"e"'],
      ],
      body: Buffer.from(body).toString('base64'),
      durationMs: 1,
      resolvedAddress: '93.184.216.34',
    });
    const text = shapeResponse(res('application/json', `{"t":"${TEST_SECRET}"}`), [TEST_SECRET]);
    expect(text.bodyEncoding).toBe('text');
    expect(text.body).toBe(`{"t":"${REDACTED}"}`);
    expect(text.headers).toEqual([
      ['content-type', 'application/json'],
      ['x-ratelimit-remaining', '5'],
      ['ratelimit-policy', '1;w=1'],
      ['location', `https://h/?v=${REDACTED}`],
      ['etag', '"e"'],
    ]);
    const bin = shapeResponse(res('application/octet-stream', `xx${TEST_SECRET}yy`), [TEST_SECRET]);
    expect(bin.bodyEncoding).toBe('base64');
    expect(Buffer.from(bin.body, 'base64').toString()).toBe(`xx${REDACTED}yy`);
  });
});

describe('TC-PX-082 {{google:SLOT:scope}} (FR-07.10, SEC-34)', () => {
  const url = parseTemplatedUrl('https://searchconsole.googleapis.com/webmasters/v3/sites');
  const none = { bytes: null, text: null };
  const bearer = 'Bearer {{google:GOOGLE_KEY:webmasters.readonly}}';

  it('references its slot as a token to ask for, not as a value to put in', () => {
    const headers: [string, string][] = [
      ['authorization', bearer],
      ['x-other', '{{secrets.OTHER}}'],
    ];
    expect(referencedSlots(url.template, url, headers, none)).toEqual({
      slots: ['GOOGLE_KEY', 'OTHER'],
      malformed: false,
      outsideHeaders: [],
      headerUses: new Map([
        ['GOOGLE_KEY', 1],
        ['OTHER', 1],
      ]),
      direct: ['OTHER'],
      google: [{ slot: 'GOOGLE_KEY', scope: 'webmasters.readonly' }],
    });
    // The same token asked for twice is one token; in two headers it is two uses of the key.
    const twice = referencedSlots(
      url.template,
      url,
      [
        ['authorization', bearer],
        ['x-again', bearer],
      ],
      none,
    );
    expect(twice.google).toHaveLength(1);
    expect(twice.headerUses.get('GOOGLE_KEY')).toBe(2);
  });

  it('only in a header value, well formed, and for a scope on the list', () => {
    for (const bad of [
      '{{google:key:webmasters.readonly}}',
      '{{google:GOOGLE_KEY}}',
      '{{google:GOOGLE_KEY:webmasters.readonly}',
    ])
      expect(
        referencedSlots(url.template, url, [['authorization', bad]], none).malformed,
        bad,
      ).toBe(true);
    const inUrl = parseTemplatedUrl(
      'https://searchconsole.googleapis.com/?t={{google:GOOGLE_KEY:webmasters.readonly}}',
    );
    expect(fail(() => referencedSlots(inUrl.template, inUrl, [], none)).code).toBe(
      'VALIDATION_FAILED',
    );
    const body = templatedBody(inner({ body: `{"a":"${bearer}"}` }), 200);
    expect(fail(() => referencedSlots(url.template, url, [], body)).code).toBe('VALIDATION_FAILED');
    // A scope that could change things, or any other, is refused by name.
    for (const scope of [
      'webmasters',
      'cloud-platform',
      'cloud-platform.read-only',
      'androidpublisher',
      'drive',
    ]) {
      const error = fail(() =>
        referencedSlots(
          url.template,
          url,
          [['authorization', `Bearer {{google:GOOGLE_KEY:${scope}}}`]],
          none,
        ),
      );
      expect([error.code, error.errors?.[0]?.message], scope).toEqual([
        'VALIDATION_FAILED',
        `Dotpane asks Google only for these: ${GOOGLE_SCOPES.join(', ')}.`,
      ]);
    }
  });

  it('is filled with the token, never with the key file, and never read again', () => {
    const file = '{"type":"service_account","private_key":"-----BEGIN…"}';
    const tokens = new Map([
      [googleUseKey('GOOGLE_KEY', 'webmasters.readonly'), 'ya29.{{secrets.OTHER}}'],
    ]);
    const out = substitute(
      url,
      [
        ['authorization', bearer],
        ['x-other', '{{secrets.OTHER}}'],
      ],
      none,
      values({ GOOGLE_KEY: file, OTHER: 'other-value' }),
      100,
      MAX_VALUE,
      tokens,
    );
    expect(out.headers).toEqual([
      ['authorization', 'Bearer ya29.{{secrets.OTHER}}'],
      ['x-other', 'other-value'],
    ]);
    expect(JSON.stringify(out)).not.toContain('service_account');
    // A text body is not a place for one: it stays as written (and step 6 has refused it).
    const body = templatedBody(inner({ body: bearer }), 200);
    expect(
      substitute(url, [], body, values({}), 200, MAX_VALUE, tokens).body?.toString('utf8'),
    ).toBe(bearer);
  });

  it('counts as the longest a key may be when sizes are decided (LR-49)', () => {
    expect(filledBytesAtMost(bearer, 8192, true)).toBe('Bearer '.length + 8192);
    expect(filledBytesAtMost(bearer, 8192, false)).toBe(Buffer.byteLength(bearer));
  });
});
