// TEST-PLAN §3.3 (security cases) through the real stack: api → signed egress → HTTPS
// mock-upstream. SEC-01, SEC-03, SEC-04, SEC-05, SEC-11, SEC-15, SEC-16, SEC-19, SEC-34.
import { verifyJwtRs256 } from '@dotpane/crypto';
import { mockGoogleToken } from '@dotpane/mock-upstream';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { SHORT_SECRET, TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import { type TestGoogleKey, testGoogleKey } from '../testing/google-key.ts';
import { disconnectRedis, reconnectRedis } from '../testing/harness.ts';
import {
  ATTACKER,
  createProxyStack,
  DOWN,
  fixtureManifest,
  GOOGLE_API,
  GOOGLE_TOKEN,
  MU,
  OTHER,
  problemCode,
  proxied,
  type ProxyStack,
  proxyFixture,
} from '../testing/proxy-stack.ts';
import { expectStatus } from '../testing/resources.ts';
import { secretForms, sweepForSecrets } from '../testing/sweep.ts';
import { inflightKey, usageKey } from './proxy.service.ts';

let s: ProxyStack;
beforeAll(async () => {
  s = await createProxyStack();
});
afterAll(async () => {
  await s.close();
});
beforeEach(async () => {
  await s.reset();
});

const at = (path: string, host = MU) => `https://${host}${path}`;
const bearer: [string, string][] = [['authorization', 'Bearer {{secrets.TEST_TOKEN}}']];
const bare: [string, string][] = [['authorization', '{{secrets.TEST_TOKEN}}']];
const leaks = (text: string, value = TEST_SECRET) =>
  secretForms(value).some((f) => text.includes(f));
const decoded = (r: { body: string; bodyEncoding: string }) =>
  r.bodyEncoding === 'base64' ? Buffer.from(r.body, 'base64').toString('utf8') : r.body;

describe('destination and URL rules (SEC-01, SEC-15)', () => {
  it('TC-PX-002 a host outside network never reaches egress', async () => {
    const f = await proxyFixture(s, 'px2');
    expect(problemCode(await f.proxy({ url: 'https://api.github.com/', headers: bearer }))).toEqual(
      [403, 'PROXY_HOST_NOT_ALLOWED'],
    );
    expect(s.egressCalls()).toBe(0);
  });

  it('TC-PX-004 TC-PX-018 URL rules and placeholders in the authority are enforced in the api', async () => {
    const f = await proxyFixture(s, 'px4');
    for (const url of [
      `http://${MU}/`,
      `https://${MU}:8443/`,
      'https://10.0.0.1/',
      `https://u:p@${MU}/`,
      'https://{{secrets.TEST_TOKEN}}.mock.dotpane.com/',
      `https://${MU}:{{secrets.TEST_TOKEN}}/`,
      `https://{{secrets.TEST_TOKEN}}@${MU}/`,
      `{{secrets.TEST_TOKEN}}://${MU}/`,
    ])
      expect(problemCode(await f.proxy({ url })), url).toEqual([400, 'PROXY_URL_INVALID']);
    expect(s.egressCalls()).toBe(0);
  });

  it('TC-PX-005 a placeholder in the path is percent-encoded and keeps the path structure', async () => {
    const f = await proxyFixture(s, 'px5', { value: 'a/b?c#d%e f' });
    expectStatus(await f.proxy({ url: at('/echo/{{secrets.TEST_TOKEN}}/x') }), 200);
    expect((await s.muRequests())[0]?.path).toBe('/echo/a%2Fb%3Fc%23d%25e%20f/x');
  });

  it('TC-PX-009 placeholders in a binary body are sent as they are', async () => {
    const f = await proxyFixture(s, 'px9');
    const bytes = Buffer.from('raw {{secrets.TEST_TOKEN}} bytes');
    const res = proxied(
      await f.proxy({
        method: 'POST',
        url: at('/echo'),
        body: bytes.toString('base64'),
        bodyEncoding: 'base64',
      }),
    );
    const echo = JSON.parse(decoded(res)) as { bodyBase64: string };
    expect(Buffer.from(echo.bodyBase64, 'base64')).toEqual(bytes);
  });
});

describe('placeholder rules (SEC-15, OQ-10)', () => {
  it('TC-PX-012 TC-PX-013 malformed, lowercase and unknown placeholders', async () => {
    const f = await proxyFixture(s, 'px12');
    for (const value of [
      '{{secrets.test_token}}',
      '{{secrets.}}',
      '{{ secrets.1ABC }}',
      '{{secrets.TEST_TOKEN}',
      '{{secrets.NOT_IN_MANIFEST}}',
    ])
      expect(
        problemCode(await f.proxy({ url: at('/echo'), headers: [['x-v', value]] })),
        value,
      ).toEqual([400, 'PROXY_SECRET_UNKNOWN_SLOT']);
    expect(s.egressCalls()).toBe(0);
  });

  it('TC-PX-014 an unbound slot', async () => {
    const f = await proxyFixture(s, 'px14');
    await f.bind(f.instanceId, { TEST_TOKEN: null });
    expect(problemCode(await f.proxy({ url: at('/echo'), headers: bearer }))).toEqual([
      409,
      'PROXY_SECRET_NOT_BOUND',
    ]);
    expect(s.egressCalls()).toBe(0);
  });

  it('TC-PX-015 TC-PX-016 the host must be in the slot hosts and in the secret allowedHosts', async () => {
    const f = await proxyFixture(s, 'px15');
    expect(problemCode(await f.proxy({ url: at('/?t={{secrets.TEST_TOKEN}}', OTHER) }))).toEqual([
      403,
      'PROXY_SECRET_HOST_MISMATCH',
    ]);
    // v2 allows OTHER for the slot; the vault secret still only allows MU.
    await f.a.saveVersion(
      f.paneId,
      fixtureManifest({
        secrets: { TEST_TOKEN: { label: 'T', hosts: [MU, OTHER], required: true } },
      }),
    );
    expect(problemCode(await f.proxy({ url: at('/', OTHER), headers: bearer }))).toEqual([
      403,
      'PROXY_SECRET_HOST_MISMATCH',
    ]);
    expect(s.egressCalls()).toBe(0);
  });

  it('TC-PX-017 the full SEC-15 matrix against an attacker-controlled host', async () => {
    const actual: [string, unknown][] = [];
    const expected: [string, unknown][] = [];
    let row = 0;
    for (const network of [false, true])
      for (const slotHost of [false, true])
        for (const secretHost of [false, true])
          for (const bound of [false, true]) {
            row += 1;
            const manifest = fixtureManifest({
              secrets: {
                TEST_TOKEN: { label: 'T', hosts: slotHost ? [MU, ATTACKER] : [MU], required: true },
              },
              network: network ? [MU, ATTACKER] : [MU],
            });
            const label = `n${String(network)}s${String(slotHost)}v${String(secretHost)}b${String(bound)}`;
            if (slotHost && !network) {
              // OQ-38: such a manifest can't be saved, so the row can't exist.
              const probe = await proxyFixture(s, `px17-${String(row)}`, { bind: false });
              await probe.a.call('PUT', `/v1/panes/${probe.paneId}/draft`, {
                html: '',
                css: '',
                js: '',
                manifest,
              });
              const saved = await probe.a.call('POST', `/v1/panes/${probe.paneId}/versions`);
              actual.push([label, saved.statusCode]);
              expected.push([label, 422]);
              continue;
            }
            await s.reset();
            const f = await proxyFixture(s, `px17-${String(row)}`, {
              manifest,
              bind: bound,
              allowedHosts: secretHost ? [MU, ATTACKER] : [MU],
            });
            const res = await f.proxy({ url: at('/echo', ATTACKER), headers: bearer });
            const sent = (await s.muRequests())[0]?.headers['authorization'] ?? null;
            actual.push([
              label,
              res.statusCode === 200 ? ['ok', sent] : [...problemCode(res), s.egressCalls(), sent],
            ]);
            expected.push([
              label,
              !network
                ? [403, 'PROXY_HOST_NOT_ALLOWED', 0, null]
                : !bound
                  ? [409, 'PROXY_SECRET_NOT_BOUND', 0, null]
                  : !slotHost || !secretHost
                    ? [403, 'PROXY_SECRET_HOST_MISMATCH', 0, null]
                    : ['ok', `Bearer ${TEST_SECRET}`],
            ]);
          }
    expect(row).toBe(16);
    // Only the all-true row reaches egress, and only it carries the secret.
    expect(actual).toEqual(expected);
  });

  it('TC-PX-019 a placeholder in a header name', async () => {
    const f = await proxyFixture(s, 'px19');
    expect(
      problemCode(
        await f.proxy({ url: at('/echo'), headers: [['x-{{secrets.TEST_TOKEN}}', 'v']] }),
      ),
    ).toEqual([400, 'VALIDATION_FAILED']);
  });

  it('TC-PX-020 forbidden headers are dropped; header limits apply before and after substitution', async () => {
    const f = await proxyFixture(s, 'px20');
    const forbidden = [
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
    ];
    expectStatus(
      await f.proxy({
        url: at('/echo'),
        headers: forbidden.map((h): [string, string] => [h, 'x']),
      }),
      200,
    );
    const seen = (await s.muRequests())[0]?.headers ?? {};
    for (const h of forbidden.filter((x) => x !== 'host' && x !== 'connection'))
      expect(seen[h], h).toBeUndefined();
    expect(seen['host']).toBe(MU);

    const many = Array.from({ length: 31 }, (_, i): [string, string] => [`x-${String(i)}`, 'v']);
    expect(problemCode(await f.proxy({ url: at('/echo'), headers: many }))).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
    expect(
      problemCode(await f.proxy({ url: at('/echo'), headers: [['x-big', 'v'.repeat(8 * 1024)]] })),
    ).toEqual([400, 'VALIDATION_FAILED']);
    // An 8 KB secret in one header is fine: the post-substitution cap is 64 KB (OQ-36).
    const g = await proxyFixture(s, 'px20b', { value: TEST_SECRET.repeat(282) });
    expectStatus(await g.proxy({ url: at('/echo'), headers: bare }), 200);
  });
});

describe('where a key may go, and who may change things (LR-64, SEC-15)', () => {
  it('TC-PX-078 a key goes in one header unless its owner allows the address and body', async () => {
    const f = await proxyFixture(s, 'px78');
    const key = await f.createSecret('HEADER_ONLY', 'header-only-value-0001', [MU], 'header');
    // A fresh secret's default, shown in the vault.
    const listed = expectStatus<{ id: string; placement: string }[]>(
      await f.a.call('GET', '/v1/secrets'),
      200,
    );
    expect(listed.find((x) => x.id === key)?.placement).toBe('header');
    await f.bind(f.instanceId, { TEST_TOKEN: key });
    const refused = [
      { url: at('/echo?k={{secrets.TEST_TOKEN}}') },
      { url: at('/echo/{{secrets.TEST_TOKEN}}') },
      { url: at('/echo'), method: 'POST', body: '{"k":"{{secrets.TEST_TOKEN}}"}' },
      {
        url: at('/echo'),
        headers: [
          ['authorization', 'Bearer {{secrets.TEST_TOKEN}}'],
          ['x-copy', '{{secrets.TEST_TOKEN}}'],
        ],
      },
    ];
    for (const request of refused)
      expect(problemCode(await f.proxy(request)), JSON.stringify(request)).toEqual([
        403,
        'PROXY_SECRET_PLACEMENT',
      ]);
    expect(s.egressCalls()).toBe(0);
    // One header is fine.
    proxied(
      await f.proxy({
        url: at('/echo'),
        headers: [['authorization', 'Bearer {{secrets.TEST_TOKEN}}']],
      }),
    );
    // Its owner allows the address and body: the same address call goes out.
    expectStatus(await f.a.call('PATCH', `/v1/secrets/${key}`, { placement: 'anywhere' }), 200);
    proxied(await f.proxy({ url: at('/echo?k={{secrets.TEST_TOKEN}}') }));
    // Two headers stay refused whatever the setting.
    expect(problemCode(await f.proxy(refused[3] ?? {}))).toEqual([403, 'PROXY_SECRET_PLACEMENT']);
  });

  it('TC-PX-079 a pane someone else wrote only reads, unless the user lets it change things at a host', async () => {
    const f = await proxyFixture(s, 'px79');
    const write = { url: at('/echo'), method: 'POST', body: '{}', headers: bearer };
    // The user's own pane may write.
    proxied(await f.proxy(write));
    // The same pane from a file is someone else's code: reads go out, writes don't.
    await s.t.database.pool.query('update panes set imported = true where id = $1', [f.paneId]);
    proxied(await f.proxy({ url: at('/echo'), headers: bearer }));
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
      expect(problemCode(await f.proxy({ ...write, method })), method).toEqual([403, 'FORBIDDEN']);
    const before = s.egressCalls();
    // The user switches writes on for its host; only a host in the pane's network can be chosen.
    expect(
      (await f.a.call('PUT', `/v1/panes/${f.paneId}/write-hosts`, { hosts: ['evil.example.com'] }))
        .statusCode,
    ).toBe(422);
    expect(
      expectStatus(
        await f.a.call('PUT', `/v1/panes/${f.paneId}/write-hosts`, { hosts: [MU, MU] }),
        200,
      ),
    ).toEqual({ applies: true, hosts: [MU] });
    proxied(await f.proxy(write));
    expect(s.egressCalls()).toBe(before + 1);
    // Off again: refused again. Another user can't read or change it.
    expectStatus(await f.a.call('PUT', `/v1/panes/${f.paneId}/write-hosts`, { hosts: [] }), 200);
    expect(problemCode(await f.proxy(write))).toEqual([403, 'FORBIDDEN']);
    const b = await proxyFixture(s, 'px79-b');
    expect((await b.a.call('GET', `/v1/panes/${f.paneId}/write-hosts`)).statusCode).toBe(404);
    expect(
      (await b.a.call('PUT', `/v1/panes/${f.paneId}/write-hosts`, { hosts: [MU] })).statusCode,
    ).toBe(404);
    // The user's own pane says the rule doesn't apply to it.
    expect(expectStatus(await b.a.call('GET', `/v1/panes/${b.paneId}/write-hosts`), 200)).toEqual({
      applies: false,
      hosts: [],
    });
  });
});

describe('Basic credentials (FR-07.9, SEC-04, SEC-15)', () => {
  const EMAIL = 'you@example.com';
  const twoSlots = (over: Record<string, unknown> = {}) =>
    fixtureManifest({
      secrets: {
        TEST_EMAIL: { label: 'Email', hosts: [MU], required: true },
        TEST_TOKEN: { label: 'Token', hosts: [MU], required: true },
      },
      ...over,
    });
  const basic: [string, string][] = [['authorization', 'Basic {{basic:TEST_EMAIL:TEST_TOKEN}}']];
  const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

  async function basicFixture(
    label: string,
    options: { manifest?: string; emailHosts?: string[]; bindEmail?: boolean } = {},
  ) {
    const f = await proxyFixture(s, label, { manifest: options.manifest ?? twoSlots() });
    const email = await f.createSecret('TEST_EMAIL', EMAIL, options.emailHosts);
    await f.bind(f.instanceId, {
      TEST_TOKEN: f.secretId,
      ...(options.bindEmail === false ? {} : { TEST_EMAIL: email }),
    });
    return f;
  }

  it('TC-PX-068 the api fills in base64(user:password); both slots pass every SEC-15 check', async () => {
    const f = await basicFixture('px68');
    proxied(await f.proxy({ url: at('/echo'), headers: basic }));
    expect((await s.muRequests())[0]?.headers['authorization']).toBe(
      `Basic ${b64(`${EMAIL}:${TEST_SECRET}`)}`,
    );

    // Each failure is refused in the api: egress never sees the call.
    await s.reset();
    const unbound = await basicFixture('px68-unbound', { bindEmail: false });
    expect(problemCode(await unbound.proxy({ url: at('/echo'), headers: basic }))).toEqual([
      409,
      'PROXY_SECRET_NOT_BOUND',
    ]);
    const elsewhere = await basicFixture('px68-hosts', { emailHosts: [OTHER] });
    expect(problemCode(await elsewhere.proxy({ url: at('/echo'), headers: basic }))).toEqual([
      403,
      'PROXY_SECRET_HOST_MISMATCH',
    ]);
    const undeclared = await proxyFixture(s, 'px68-undeclared');
    expect(problemCode(await undeclared.proxy({ url: at('/echo'), headers: basic }))).toEqual([
      400,
      'PROXY_SECRET_UNKNOWN_SLOT',
    ]);
    expect(
      problemCode(
        await f.proxy({ url: at('/echo?a={{basic:TEST_EMAIL:TEST_TOKEN}}'), headers: [] }),
      ),
    ).toEqual([400, 'VALIDATION_FAILED']);
    expect(
      problemCode(
        await f.proxy({ url: at('/echo'), headers: [['authorization', '{{basic:TEST_EMAIL}}']] }),
      ),
    ).toEqual([400, 'PROXY_SECRET_UNKNOWN_SLOT']);
    expect(s.egressCalls()).toBe(0);
  });

  it('TC-PX-069 the credential is redacted in every encoding, like a secret', async () => {
    const f = await basicFixture('px69');
    const credential = `${EMAIL}:${TEST_SECRET}`;
    for (const enc of ['raw', 'pct', 'b64', 'b64url']) {
      const res = proxied(
        await f.proxy({
          url: at(`/leak?enc=${enc}`),
          headers: [['authorization', '{{basic:TEST_EMAIL:TEST_TOKEN}}']],
        }),
      );
      expect(res.body, enc).toBe('leaked:[redacted]');
      expect(leaks(res.body, credential) || leaks(res.body, b64(credential)), enc).toBe(false);
      expect(leaks(res.body), enc).toBe(false);
    }
  });
});

describe('Google service-account tokens (FR-07.10, SEC-34)', () => {
  const google = (scope = 'webmasters.readonly'): [string, string][] => [
    ['authorization', `Bearer {{google:GOOGLE_KEY:${scope}}}`],
  ];
  const googleManifest = () =>
    fixtureManifest({
      secrets: { GOOGLE_KEY: { label: 'Key file', hosts: [GOOGLE_API, MU], required: true } },
      network: [GOOGLE_API, MU],
    });
  /** A line from the middle of the private key: no request, answer, log or cache may hold it. */
  const keyLine = (key: TestGoogleKey) => key.privateKeyPem.split('\n')[3] ?? 'no such line';

  async function googleFixture(
    label: string,
    options: {
      /** The service account the key file is for. */
      email?: string;
      /** Stored in place of a key file. */
      value?: string;
      bind?: boolean;
      placement?: 'header' | 'anywhere';
    } = {},
  ) {
    const key = testGoogleKey(options.email);
    const f = await proxyFixture(s, label, { manifest: googleManifest(), bind: false });
    const secretId = await f.createSecret(
      'GOOGLE_KEY',
      options.value ?? key.file,
      [GOOGLE_API, MU],
      options.placement ?? 'header',
    );
    if (options.bind !== false) await f.bind(f.instanceId, { GOOGLE_KEY: secretId });
    return { f, key, secretId };
  }

  it('TC-PX-083 the API gets a token bought with a signed request; the key file goes nowhere', async () => {
    const { f, key } = await googleFixture('px83');
    const res = proxied(await f.proxy({ url: at('/echo', GOOGLE_API), headers: google() }));

    // One signed request to Google's token address: this key's, for this scope, for an hour.
    const grants = await s.muTokenGrants();
    expect(grants.map((g) => g.grantType)).toEqual(['urn:ietf:params:oauth:grant-type:jwt-bearer']);
    const assertion = grants[0]?.assertion ?? '';
    expect(verifyJwtRs256(assertion, key.publicKeyPem)).toBe(true);
    const claimed = JSON.parse(
      Buffer.from(assertion.split('.')[1] ?? '', 'base64url').toString('utf8'),
    ) as {
      iat: number;
      exp: number;
    };
    expect(claimed).toMatchObject({
      iss: key.clientEmail,
      scope: 'https://www.googleapis.com/auth/webmasters.readonly',
      aud: 'https://oauth2.googleapis.com/token',
    });
    expect(claimed.exp - claimed.iat).toBe(3600);

    // The API host got the token that request bought, and the pane sees it redacted.
    const token = mockGoogleToken(assertion);
    const requests = await s.muRequests();
    expect(requests.map((r) => [r.host, r.path])).toEqual([
      [GOOGLE_TOKEN, '/token'],
      [GOOGLE_API, '/echo'],
    ]);
    expect(requests[1]?.headers['authorization']).toBe(`Bearer ${token}`);
    expect(decoded(res)).toContain('Bearer [redacted]');
    expect(leaks(decoded(res), token)).toBe(false);

    // The next call uses the token in hand: Google is not asked again.
    proxied(await f.proxy({ url: at('/echo', GOOGLE_API), headers: google() }));
    expect(await s.muTokenGrants()).toHaveLength(1);
    expect((await s.muRequests()).at(-1)?.headers['authorization']).toBe(`Bearer ${token}`);

    // Neither the private key, the signed request nor the token is in a request's headers, a
    // log line or Redis.
    const everywhere = [
      JSON.stringify((await s.muRequests()).map((r) => ({ ...r.headers, authorization: '' }))),
      s.t.logs.text(),
      s.egressLogs.text(),
    ];
    for (const k of await s.t.redis.keys('*'))
      everywhere.push(
        (await s.t.redis.type(k)) === 'string' ? ((await s.t.redis.get(k)) ?? '') : k,
      );
    for (const text of everywhere)
      for (const secret of [keyLine(key), assertion, token])
        expect(text.includes(secret)).toBe(false);
  });

  it('TC-PX-084 every refusal happens before anything leaves Dotpane', async () => {
    const { f } = await googleFixture('px84');
    const refused = async (request: Record<string, unknown>, from = f): Promise<[number, string]> =>
      problemCode(await from.proxy(request));

    // Not a Google API host, though the pane and the key both allow it.
    expect(await refused({ url: at('/echo'), headers: google() })).toEqual([
      403,
      'PROXY_SECRET_HOST_MISMATCH',
    ]);
    // A scope that is not on the list: one that writes, and one that reaches everything.
    for (const scope of ['webmasters', 'cloud-platform', 'cloud-platform.read-only', 'drive'])
      expect(
        await refused({ url: at('/echo', GOOGLE_API), headers: google(scope) }),
        scope,
      ).toEqual([400, 'VALIDATION_FAILED']);
    // Outside a header, and malformed.
    expect(
      await refused({
        url: at('/echo?t={{google:GOOGLE_KEY:webmasters.readonly}}', GOOGLE_API),
      }),
    ).toEqual([400, 'VALIDATION_FAILED']);
    expect(
      await refused({
        method: 'POST',
        url: at('/echo', GOOGLE_API),
        body: '{{google:GOOGLE_KEY:webmasters.readonly}}',
        bodyEncoding: 'text',
      }),
    ).toEqual([400, 'VALIDATION_FAILED']);
    expect(
      await refused({
        url: at('/echo', GOOGLE_API),
        headers: [['authorization', 'Bearer {{google:GOOGLE_KEY}}']],
      }),
    ).toEqual([400, 'PROXY_SECRET_UNKNOWN_SLOT']);
    // A slot the manifest doesn't name, and one with no key set.
    expect(
      await refused({
        url: at('/echo', GOOGLE_API),
        headers: [['authorization', 'Bearer {{google:OTHER_KEY:webmasters.readonly}}']],
      }),
    ).toEqual([400, 'PROXY_SECRET_UNKNOWN_SLOT']);
    const unbound = await googleFixture('px84-unbound', { bind: false });
    expect(await refused({ url: at('/echo', GOOGLE_API), headers: google() }, unbound.f)).toEqual([
      409,
      'PROXY_SECRET_NOT_BOUND',
    ]);
    // A key that is not a key file.
    const plain = await googleFixture('px84-plain', { value: TEST_SECRET });
    expect(await refused({ url: at('/echo', GOOGLE_API), headers: google() }, plain.f)).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
    // The key file itself is never sent: not in a header, not in the address, not in a body.
    const open = await googleFixture('px84-open', { placement: 'anywhere' });
    for (const request of [
      { url: at('/echo', GOOGLE_API), headers: [['x-key', '{{secrets.GOOGLE_KEY}}']] },
      { url: at('/echo?k={{secrets.GOOGLE_KEY}}', GOOGLE_API) },
      { url: at('/echo?k={{secrets.GOOGLE_KEY}}') },
      {
        method: 'POST',
        url: at('/echo', GOOGLE_API),
        body: '{{secrets.GOOGLE_KEY}}',
        bodyEncoding: 'text',
      },
      {
        url: at('/echo', GOOGLE_API),
        headers: [['authorization', '{{basic:GOOGLE_KEY:GOOGLE_KEY}}']],
      },
    ])
      expect(await refused(request, open.f), JSON.stringify(request)).toEqual([
        400,
        'VALIDATION_FAILED',
      ]);

    expect(s.egressCalls()).toBe(0);
    expect(await s.muRequests()).toEqual([]);
  });

  it('TC-PX-085 the token is redacted in every encoding, and Google’s refusal costs no call', async () => {
    const { f } = await googleFixture('px85');
    for (const enc of ['raw', 'pct', 'b64', 'b64url']) {
      const res = proxied(
        await f.proxy({
          url: at(`/leak?enc=${enc}`, GOOGLE_API),
          headers: [['authorization', '{{google:GOOGLE_KEY:webmasters.readonly}}']],
        }),
      );
      expect(res.body, enc).toBe('leaked:[redacted]');
    }
    const token = mockGoogleToken((await s.muTokenGrants())[0]?.assertion ?? '');
    expect(s.t.responses.some((r) => leaks(r.body, token))).toBe(false);

    // Google turns the key away: the pane is told which slot and Google's short reason, the API
    // is never called, the call is not one of the month's, and Google is not asked again at once.
    await s.reset();
    const bad = await googleFixture('px85-refused', {
      email: 'refused@example-project.iam.gserviceaccount.com',
    });
    for (let i = 0; i < 2; i += 1) {
      const res = await bad.f.proxy({ url: at('/echo', GOOGLE_API), headers: google() });
      expect(problemCode(res)).toEqual([502, 'PROXY_UPSTREAM_ERROR']);
      expect(res.json<{ detail: string }>().detail).toBe(
        'Google did not accept the key file for GOOGLE_KEY (invalid_grant).',
      );
    }
    expect((await s.muRequests()).map((r) => [r.host, r.path])).toEqual([[GOOGLE_TOKEN, '/token']]);
    expect(await s.t.redis.get(usageKey(bad.f.a.userId, s.t.clock.now()))).toBeNull();
  });
});

describe('scrubbing (SEC-04, OQ-47)', () => {
  it('TC-PX-025 TC-PX-026 TC-PX-027 raw, percent-encoded, base64 and base64url echoes are redacted', async () => {
    const f = await proxyFixture(s, 'px25');
    for (const enc of ['raw', 'pct', 'b64', 'b64url']) {
      const res = proxied(await f.proxy({ url: at(`/leak?enc=${enc}`), headers: bare }));
      expect(res.body, enc).toBe('leaked:[redacted]');
      expect(leaks(res.body), enc).toBe(false);
    }
  });

  it('TC-PX-028 secrets echoed in response headers are redacted', async () => {
    const f = await proxyFixture(s, 'px28');
    const res = proxied(await f.proxy({ url: at('/leak?in=header'), headers: bare }));
    for (const name of ['location', 'link', 'x-ratelimit-echo']) {
      const value = res.headers.find(([k]) => k === name)?.[1] ?? '';
      expect(value, name).toContain('[redacted]');
      expect(leaks(value), name).toBe(false);
    }
  });

  it('TC-PX-029 a secret shorter than 8 characters is not scrubbed and is flagged weak', async () => {
    const f = await proxyFixture(s, 'px29', { value: SHORT_SECRET });
    const res = proxied(await f.proxy({ url: at('/leak'), headers: bare }));
    expect(res.body).toBe(`leaked:${SHORT_SECRET}`);
    const list = expectStatus<{ id: string; weak: boolean }[]>(
      await f.a.call('GET', '/v1/secrets'),
      200,
    );
    expect(list.find((x) => x.id === f.secretId)?.weak).toBe(true);
  });

  it('TC-PX-030 binary bodies are scrubbed too', async () => {
    const f = await proxyFixture(s, 'px30');
    const res = proxied(
      await f.proxy({ url: at('/leak?enc=raw&type=application/octet-stream'), headers: bare }),
    );
    expect(res.bodyEncoding).toBe('base64');
    expect(Buffer.from(res.body, 'base64').toString()).toBe('leaked:[redacted]');
  });
});

describe('cache (SEC-03, SEC-11, OQ-06)', () => {
  it('TC-PX-032 cache keys and values hold no secret', async () => {
    const f = await proxyFixture(s, 'px32');
    for (let i = 0; i < 2; i += 1)
      expectStatus(await f.proxy({ url: at('/leak?enc=b64'), headers: bare, cache: 30 }), 200);
    const keys = await s.t.redis.keys(`cache:proxy:${f.a.userId}:*`);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(new RegExp(`^cache:proxy:${f.a.userId}:[0-9a-f]{64}$`));
    for (const key of await s.t.redis.keys('*')) {
      const value = (await s.t.redis.type(key)) === 'string' ? await s.t.redis.get(key) : '';
      expect([leaks(key), leaks(value ?? '')], key).toEqual([false, false]);
    }
  });

  it('TC-PX-033 users never share cache entries', async () => {
    const a = await proxyFixture(s, 'px33a');
    const b = await proxyFixture(s, 'px33b');
    const call = (f: typeof a) =>
      f.proxy({ url: at('/count'), headers: [...bearer, ['x-count-key', 'px33']], cache: 60 });
    const countOf = async (f: typeof a) =>
      JSON.parse(proxied(await call(f)).body) as { count: number };
    expect((await countOf(a)).count).toBe(1);
    expect((await countOf(a)).count).toBe(1);
    const fromB = proxied(await call(b));
    expect([fromB.fromCache, (JSON.parse(fromB.body) as { count: number }).count]).toEqual([
      false,
      2,
    ]);
  });

  it('TC-PX-034 instances bound to different secrets never share an entry; an update misses', async () => {
    const f = await proxyFixture(s, 'px34');
    const second = expectStatus<{ id: string }>(
      await f.a.call('POST', `/v1/canvases/${f.canvasId}/instances`, { paneId: f.paneId }),
      201,
    );
    const otherSecret = await f.createSecret('TEST_TOKEN_TWO', `${TEST_SECRET}-two`);
    await f.bind(second.id, { TEST_TOKEN: otherSecret });
    const call = (instanceId: string) =>
      f.proxy(
        { url: at('/count'), headers: [...bearer, ['x-count-key', 'px34']], cache: 60 },
        { type: 'instance', instanceId },
      );
    const count = async (instanceId: string) => {
      const r = proxied(await call(instanceId));
      return [(JSON.parse(r.body) as { count: number }).count, r.fromCache];
    };
    expect(await count(f.instanceId)).toEqual([1, false]);
    expect(await count(second.id)).toEqual([2, false]);
    expect(await count(f.instanceId)).toEqual([1, true]);
    expectStatus(
      await f.a.call('PATCH', `/v1/secrets/${f.secretId}`, { value: `${TEST_SECRET}-new` }),
      200,
    );
    expect(await count(f.instanceId)).toEqual([3, false]);
  });
});

describe('limits (SEC-19)', () => {
  let limited: ProxyStack;
  beforeAll(async () => {
    limited = await createProxyStack({
      env: {
        LIMIT_PROXY_PER_MINUTE: '5',
        LIMIT_PROXY_INFLIGHT: '2',
        LIMIT_PROXY_TIMEOUT_MS: '1000',
      },
    });
  });
  afterAll(async () => {
    await limited.close();
  });

  it('TC-PX-036 the per-minute limit, then allowed again after the window', async () => {
    const f = await proxyFixture(limited, 'px36');
    for (let i = 0; i < 5; i += 1) expectStatus(await f.proxy({ url: at('/json') }), 200);
    const sixth = await f.proxy({ url: at('/json') });
    expect(problemCode(sixth)).toEqual([429, 'RATE_LIMITED']);
    expect(Number(sixth.headers['retry-after'])).toBeGreaterThan(0);
    limited.t.clock.advance(60_000);
    expectStatus(await f.proxy({ url: at('/json') }), 200);
  });

  it('TC-PX-037 the in-flight limit, and the counter returns to 0 after errors and timeouts', async () => {
    const f = await proxyFixture(limited, 'px37', {
      manifest: fixtureManifest({ network: [MU, DOWN] }),
    });
    const results = await Promise.all([0, 1, 2].map(() => f.proxy({ url: at('/slow?ms=500') })));
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 200, 429]);
    expect(problemCode(await f.proxy({ url: at('/slow?ms=3000') }))).toEqual([
      504,
      'PROXY_TIMEOUT',
    ]);
    expect(problemCode(await f.proxy({ url: `https://${DOWN}/` }))).toEqual([
      502,
      'PROXY_UPSTREAM_ERROR',
    ]);
    expect(await limited.t.redis.zcard(inflightKey(f.a.userId))).toBe(0);
  });

  it('TC-PX-038 the monthly quota', async () => {
    const f = await proxyFixture(limited, 'px38');
    await limited.t.redis.set(usageKey(f.a.userId, limited.t.clock.now()), String(100_000));
    await limited.reset();
    expect(problemCode(await f.proxy({ url: at('/json') }))).toEqual([429, 'QUOTA_EXCEEDED']);
    expect(limited.egressCalls()).toBe(0);
  });

  it('TC-PX-039 fails closed without Redis, and recovers', async () => {
    const f = await proxyFixture(limited, 'px39');
    await limited.reset();
    await disconnectRedis(limited.t.redis);
    try {
      const res = await f.proxy({ url: at('/json') });
      expect(problemCode(res)).toEqual([429, 'RATE_LIMITED']);
      expect(res.headers['retry-after']).toBe('5');
      expect(limited.egressCalls()).toBe(0);
    } finally {
      await reconnectRedis(limited.t.redis);
    }
    limited.t.clock.advance(60_000);
    expectStatus(await f.proxy({ url: at('/json') }), 200);
  });
});

describe('isolation, logs and the SEC-03 sweep', () => {
  it('TC-PX-042 another user’s instance or pane is indistinguishable from a missing one', async () => {
    const a = await proxyFixture(s, 'px42a');
    const b = await proxyFixture(s, 'px42b');
    const strip = (body: string) => ({
      ...(JSON.parse(body) as Record<string, unknown>),
      requestId: '',
    });
    const responses = await Promise.all([
      b.proxy({ url: at('/json') }, { type: 'instance', instanceId: a.instanceId }),
      b.proxy({ url: at('/json') }, { type: 'instance', instanceId: uuidv7() }),
      b.proxy({ url: at('/json') }, { type: 'preview', paneId: a.paneId }),
      b.proxy({ url: at('/json') }, { type: 'preview', paneId: uuidv7() }),
    ]);
    for (const res of responses) expect(problemCode(res)).toEqual([404, 'NOT_FOUND']);
    expect(strip(responses[0].body)).toEqual(strip(responses[1].body));
    expect(strip(responses[2].body)).toEqual(strip(responses[3].body));
    expect(s.egressCalls()).toBe(0);
  });

  it('TC-PX-048 the proxy requires a session', async () => {
    const res = await s.t.request('POST', '/v1/proxy', {
      body: {
        context: { type: 'preview', paneId: uuidv7() },
        request: { method: 'GET', url: at('/') },
      },
    });
    expect(problemCode(res)).toEqual([401, 'UNAUTHENTICATED']);
  });

  it('TC-PX-043 TC-OBS-002 proxy_logs and log lines keep placeholders; no value anywhere', async () => {
    const f = await proxyFixture(s, 'px43');
    expectStatus(
      await f.proxy({
        url: at('/echo/{{secrets.TEST_TOKEN}}/x?k={{secrets.TEST_TOKEN}}'),
        headers: bearer,
      }),
      200,
    );
    expectStatus(
      await f.proxy({
        method: 'POST',
        url: at('/echo'),
        body: '{"t":"{{secrets.TEST_TOKEN}}"}',
        headers: bearer,
      }),
      200,
    );
    const rows = await s.t.database.pool.query<{ url_template: string }>(
      'select url_template from proxy_logs where user_id = $1 order by id',
      [f.a.userId],
    );
    expect(rows.rows.map((r) => r.url_template)).toEqual([
      at('/echo/{{secrets.TEST_TOKEN}}/x?k={{secrets.TEST_TOKEN}}'),
      at('/echo'),
    ]);
    const lines = s.t.logs.entries().filter((l) => l['msg'] === 'proxy call');
    expect(lines.some((l) => String(l['urlTemplate']).includes('{{secrets.TEST_TOKEN}}'))).toBe(
      true,
    );
    // LR-49: each line names the user, so the trace outlives the account's own rows.
    expect(lines.filter((l) => l['userId'] === f.a.userId)).toHaveLength(2);
    expect(leaks(s.t.logs.text())).toBe(false);
    expect(leaks(s.egressLogs.text())).toBe(false);
  });

  it('TC-CR-021 moved ciphertext fails decryption: 500, nothing injected', async () => {
    const a = await proxyFixture(s, 'cr21a');
    const b = await proxyFixture(s, 'cr21b');
    const y = await a.createSecret('Y_SECRET', 'y-value-0f8e2a77');
    await a.bind(a.instanceId, { TEST_TOKEN: y });
    const copy = (from: string, to: string) =>
      s.t.database.pool.query(
        `update secrets t set iv = f.iv, ciphertext = f.ciphertext, auth_tag = f.auth_tag
         from secrets f where f.id = $1 and t.id = $2`,
        [from, to],
      );
    await copy(a.secretId, y); // same user, another row
    await s.reset();
    expect(problemCode(await a.proxy({ url: at('/echo'), headers: bearer }))).toEqual([
      500,
      'INTERNAL',
    ]);
    expect(s.egressCalls()).toBe(0);
    await copy(a.secretId, b.secretId); // another user's row
    expect(problemCode(await b.proxy({ url: at('/echo'), headers: bearer }))).toEqual([
      500,
      'INTERNAL',
    ]);
    expect(s.egressCalls()).toBe(0);
  });

  it('TC-AU-027 (proxy step) after account deletion, the ids are 404 and the DEK cache is empty', async () => {
    const a = await proxyFixture(s, 'au27a');
    const b = await proxyFixture(s, 'au27b');
    expectStatus(await a.proxy({ url: at('/json'), headers: bearer }), 200);
    const emailOf = await s.t.database.pool.query<{ email: string }>(
      'select email from users where id = $1',
      [a.a.userId],
    );
    const res = await a.a.call('DELETE', '/v1/me', { confirm: emailOf.rows[0]?.email });
    expect(res.statusCode).toBe(204);
    expect(s.t.dekCache.get(a.a.userId, 'local-dev')).toBeUndefined();
    await s.reset();
    expect(
      problemCode(
        await b.proxy({ url: at('/json') }, { type: 'instance', instanceId: a.instanceId }),
      ),
    ).toEqual([404, 'NOT_FOUND']);
    expect(problemCode(await a.proxy({ url: at('/json') }))).toEqual([401, 'UNAUTHENTICATED']);
    expect(s.egressCalls()).toBe(0);
  });

  it('TC-PX-044 SEC-03 sweep: logs, every table, Redis and every response hold no test secret', async () => {
    // Runs again automatically when each security-project app closes (harness, DP_SEC03_SWEEP).
    expect(s.t.responses.length).toBeGreaterThan(50);
    expect(await sweepForSecrets(s.t.database, s.t.redis, s.t.responses, s.t.logSources)).toEqual(
      [],
    );
  });
});

describe('shared answers (SEC-28, FR-07.8)', () => {
  it('TC-PX-066 only a secret-free call is answered from another user’s call, and never a secret', async () => {
    const a = await proxyFixture(s, 'px66-a');
    const b = await proxyFixture(s, 'px66-b');
    const url = at(`/json?px66=${uuidv7()}`);
    const first = proxied(await a.proxy({ url, cache: 30 }));
    const second = proxied(await b.proxy({ url, cache: 30 }));
    expect([first.fromCache, second.fromCache]).toEqual([false, true]);
    expect(second.body).toBe(first.body);
    const keys = await s.t.redis.keys('*cache:public:*');
    expect(keys.length).toBeGreaterThanOrEqual(1);
    for (const k of keys) {
      expect(k).not.toContain(a.a.userId);
      expect(k).not.toContain(b.a.userId);
    }
    // With a secret: each user's own call, and the shared keys hold no secret in any form.
    const echo = at(`/echo?px66=${uuidv7()}`);
    const own = proxied(await a.proxy({ url: echo, headers: bearer, cache: 30 }));
    const theirs = proxied(await b.proxy({ url: echo, headers: bearer, cache: 30 }));
    expect([own.fromCache, theirs.fromCache]).toEqual([false, false]);
    for (const k of await s.t.redis.keys('*cache:public:*'))
      expect(leaks((await s.t.redis.get(k)) ?? '')).toBe(false);
    expect(await sweepForSecrets(s.t.database, s.t.redis, [], [])).toEqual([]);
  });

  it('TC-PX-074 a call with a secret or a typed credential header never gets another user’s answer (LR-33)', async () => {
    const a = await proxyFixture(s, 'px74-a');
    const b = await proxyFixture(s, 'px74-b');
    // /count answers 1, 2, … per x-count-key: a shared answer would give the second user a 1.
    const counted = async (
      f: typeof a,
      extra: [string, string][],
      key: string,
    ): Promise<{ count: number; fromCache: boolean }> => {
      const r = proxied(
        await f.proxy({ url: at('/count'), headers: [['x-count-key', key], ...extra], cache: 60 }),
      );
      return { count: (JSON.parse(r.body) as { count: number }).count, fromCache: r.fromCache };
    };
    // A bound secret, the same template for both users.
    const withSecret = `px74-secret-${uuidv7()}`;
    expect(await counted(a, bearer, withSecret)).toEqual({ count: 1, fromCache: false });
    expect(await counted(b, bearer, withSecret)).toEqual({ count: 2, fromCache: false });
    // An Authorization header typed into the pane, the same text for both users.
    const typed = `px74-typed-${uuidv7()}`;
    const header: [string, string][] = [['authorization', 'Bearer typed-in-the-pane']];
    expect(await counted(a, header, typed)).toEqual({ count: 1, fromCache: false });
    expect(await counted(b, header, typed)).toEqual({ count: 2, fromCache: false });
    // The control: without either, the second user does get the first one's answer.
    const open = `px74-open-${uuidv7()}`;
    expect(await counted(a, [], open)).toEqual({ count: 1, fromCache: false });
    expect(await counted(b, [], open)).toEqual({ count: 1, fromCache: true });
  });
});
