// FR-07.10, SEC-34: a Google key file becomes a signed request, the signed request a token, and
// the token is kept in memory for under an hour. The file itself goes nowhere. The same path
// through real egress is in proxy.sec.test (TC-PX-083 to TC-PX-085).
import { parseGoogleServiceAccount, verifyJwtRs256 } from '@dotpane/crypto';
import type { EgressRequest, EgressResponse } from '@dotpane/shared';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { loadConfig } from '../config/env.ts';
import type { EgressClient } from '../egress/egress-client.ts';
import { AppError } from '../http/problem.ts';
import { createLogger } from '../logging/logger.ts';
import { testEnv } from '../testing/env.ts';
import { type TestGoogleKey, testGoogleKey } from '../testing/google-key.ts';
import { LogCapture } from '../testing/log-capture.ts';
import {
  GOOGLE_TOKEN_URL,
  GOOGLE_TOKENS_MAX,
  GoogleTokenService,
  HeldUntil,
  signAssertion,
} from './google-token.ts';

const START = new Date('2026-11-28T10:00:00.000Z');
const SECRET_ID = '0190a3c4-5b6d-7e8f-9a0b-000000000004';

let key: TestGoogleKey;
beforeAll(() => {
  key = testGoogleKey();
});

/** A made-up token, in the form Google's have. Nothing here is a real one. */
const made = (name: string) => `ya29.${name}`;

const answer = (status: number, body: unknown): EgressResponse => ({
  status,
  statusText: status === 200 ? 'OK' : 'Bad Request',
  headers: [['content-type', 'application/json']],
  body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)).toString('base64'),
  durationMs: 3,
  resolvedAddress: '93.184.216.34',
});

function setup() {
  let now = START.getTime();
  let n = 0;
  let respond = (): EgressResponse =>
    answer(200, { access_token: `ya29.token-${String((n += 1))}`, expires_in: 3599 });
  const sent: EgressRequest[] = [];
  const egress = {
    fetch: vi.fn((r: EgressRequest) => {
      sent.push(r);
      return Promise.resolve(respond());
    }),
  };
  const logs = new LogCapture();
  const service = new GoogleTokenService(
    egress as unknown as EgressClient,
    { now: () => new Date(now) },
    loadConfig(testEnv()),
    createLogger('trace', logs),
  );
  const ask = (over: Partial<Parameters<GoogleTokenService['tokenFor']>[0]> = {}) =>
    service.tokenFor({
      requestId: 'rid-1',
      slot: 'GOOGLE_KEY',
      secretId: SECRET_ID,
      updatedAt: START,
      value: key.file,
      scope: 'webmasters.readonly',
      ...over,
    });
  return {
    ask,
    sent,
    logs,
    egress,
    advance: (seconds: number) => {
      now += seconds * 1000;
    },
    respondWith: (fn: () => EgressResponse) => {
      respond = fn;
    },
  };
}

async function refusal(p: Promise<unknown>): Promise<[number, string, string]> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return [e.status, e.code, e.message];
    throw e;
  }
  throw new Error('expected an AppError');
}

const claimsOf = (assertion: string) =>
  JSON.parse(Buffer.from(assertion.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >;

describe('TC-PX-080 a Google key file and the request signed with it (FR-07.10, SEC-34)', () => {
  it('TC-PX-080 only a service account’s key file with an RSA key is one', () => {
    expect(parseGoogleServiceAccount(key.file)?.clientEmail).toBe(key.clientEmail);
    expect(parseGoogleServiceAccount(key.file)?.keyId).toBe('testkeyid0001');
    for (const value of [
      'dp_test_secret_value_7f3a9c2e',
      '{',
      '[]',
      'null',
      JSON.stringify({ type: 'authorized_user', client_email: 'a@b.c', private_key: 'x' }),
      testGoogleKey(undefined, { private_key: 'not a key' }).file,
      testGoogleKey(undefined, { client_email: 'no-at-sign' }).file,
      testGoogleKey(undefined, { private_key: undefined }).file,
    ])
      expect(parseGoogleServiceAccount(value), value.slice(0, 40)).toBeUndefined();
  });

  it('TC-PX-080 the signed request is for Google’s token address, one scope and one hour', () => {
    const account = parseGoogleServiceAccount(key.file);
    if (account === undefined) throw new Error('the test key did not parse');
    const assertion = signAssertion(account, 'playdeveloperreporting', START);
    const [header = ''] = assertion.split('.');
    expect(JSON.parse(Buffer.from(header, 'base64url').toString('utf8'))).toEqual({
      alg: 'RS256',
      typ: 'JWT',
      kid: 'testkeyid0001',
    });
    const iat = START.getTime() / 1000;
    expect(claimsOf(assertion)).toEqual({
      iss: key.clientEmail,
      scope: 'https://www.googleapis.com/auth/playdeveloperreporting',
      aud: 'https://oauth2.googleapis.com/token',
      iat,
      exp: iat + 3600,
    });
    expect(verifyJwtRs256(assertion, key.publicKeyPem)).toBe(true);
    // Another key's signature, or a changed claim, does not pass.
    expect(verifyJwtRs256(assertion, testGoogleKey().publicKeyPem)).toBe(false);
    expect(verifyJwtRs256(assertion.replace('.', '.e30'), key.publicKeyPem)).toBe(false);
    // Nothing of the private key is in what is sent.
    expect(assertion).not.toContain(key.privateKeyPem.split('\n')[1]);
  });
});

describe('TC-PX-081 asking Google for a token (FR-07.10, SEC-34)', () => {
  it('TC-PX-081 one request to Google’s own address, never the one the file names', async () => {
    const t = setup();
    const moved = testGoogleKey(undefined, { token_uri: 'https://attacker.mock.dotpane.com/t' });
    expect(await t.ask({ value: moved.file })).toBe('ya29.token-1');
    expect(t.sent).toHaveLength(1);
    const sent = t.sent[0];
    expect(sent).toMatchObject({
      method: 'POST',
      url: GOOGLE_TOKEN_URL,
      allowedHosts: ['oauth2.googleapis.com'],
      requestId: 'rid-1',
    });
    const form = new URLSearchParams(Buffer.from(sent?.body ?? '', 'base64').toString('utf8'));
    expect([...form.keys()]).toEqual(['grant_type', 'assertion']);
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    expect(claimsOf(form.get('assertion') ?? '')['iss']).toBe(moved.clientEmail);
    // The file, its private key and the token are in no log line.
    const logged = t.logs.text();
    for (const secret of ['ya29.token-1', moved.privateKeyPem.split('\n')[1] ?? 'x', 'eyJ'])
      expect(logged).not.toContain(secret);
  });

  it('TC-PX-081 a token in hand is used again until five minutes before it ends', async () => {
    const t = setup();
    expect(await t.ask()).toBe('ya29.token-1');
    t.advance(3298);
    expect(await t.ask()).toBe('ya29.token-1');
    expect(t.sent).toHaveLength(1);
    t.advance(2);
    expect(await t.ask()).toBe('ya29.token-2');
    expect(t.sent).toHaveLength(2);
  });

  it('TC-PX-081 another scope, another key or the key saved again is another token', async () => {
    const t = setup();
    expect(await t.ask()).toBe('ya29.token-1');
    expect(await t.ask({ scope: 'playdeveloperreporting' })).toBe('ya29.token-2');
    expect(await t.ask({ secretId: '0190a3c4-5b6d-7e8f-9a0b-000000000005' })).toBe('ya29.token-3');
    expect(await t.ask({ updatedAt: new Date(START.getTime() + 1) })).toBe('ya29.token-4');
    expect(await t.ask()).toBe('ya29.token-1');
    expect(t.sent).toHaveLength(4);
  });

  it('TC-PX-081 calls waiting for the same token are answered by one request', async () => {
    const t = setup();
    expect(await Promise.all([t.ask(), t.ask(), t.ask()])).toEqual([
      'ya29.token-1',
      'ya29.token-1',
      'ya29.token-1',
    ]);
    expect(t.sent).toHaveLength(1);
  });

  it('TC-PX-081 a value that is not a key file is refused before anything is sent', async () => {
    const t = setup();
    expect(await refusal(t.ask({ value: 'dp_test_secret_value_7f3a9c2e' }))).toEqual([
      400,
      'VALIDATION_FAILED',
      'The key for GOOGLE_KEY is not a Google key file.',
    ]);
    expect(t.sent).toHaveLength(0);
  });

  it('TC-PX-081 Google’s refusal names the slot and Google’s short reason, and is kept a minute', async () => {
    const t = setup();
    t.respondWith(() =>
      answer(400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' }),
    );
    const refused = [
      502,
      'PROXY_UPSTREAM_ERROR',
      'Google did not accept the key file for GOOGLE_KEY (invalid_grant).',
    ];
    expect(await refusal(t.ask())).toEqual(refused);
    expect(await refusal(t.ask())).toEqual(refused);
    expect(t.sent).toHaveLength(1);
    t.advance(61);
    t.respondWith(() => answer(200, { access_token: made('after-the-fix'), expires_in: 3599 }));
    expect(await t.ask()).toBe(made('after-the-fix'));
    expect(t.sent).toHaveLength(2);
  });

  it.each([
    ['words of its own', answer(400, { error: 'Something <b>odd</b> happened' }), 'status 400'],
    ['no JSON', answer(503, 'unavailable'), 'status 503'],
    ['a 200 with no token', answer(200, { expires_in: 3599 }), 'status 200'],
    [
      'a token that could break a header',
      answer(200, { access_token: made('bad\r\nx-evil: 1'), expires_in: 3599 }),
      'status 200',
    ],
  ])('TC-PX-081 an answer with %s is a refusal that repeats none of it', async (_, res, reason) => {
    const t = setup();
    t.respondWith(() => res);
    expect(await refusal(t.ask())).toEqual([
      502,
      'PROXY_UPSTREAM_ERROR',
      `Google did not accept the key file for GOOGLE_KEY (${reason}).`,
    ]);
  });

  it('TC-PX-081 a token that ends within five minutes is used once and not kept', async () => {
    const t = setup();
    t.respondWith(() => answer(200, { access_token: made('short-lived'), expires_in: 120 }));
    expect(await t.ask()).toBe(made('short-lived'));
    expect(await t.ask()).toBe(made('short-lived'));
    expect(t.sent).toHaveLength(2);
  });

  it('TC-PX-081 at most a fixed number are held: the ended go first, then the oldest', () => {
    expect(GOOGLE_TOKENS_MAX).toBe(5000);
    const held = new HeldUntil<{ until: number; v: string }>(3);
    held.set('a', { until: 100, v: 'a' }, 0);
    held.set('b', { until: 10, v: 'b' }, 0);
    held.set('c', { until: 100, v: 'c' }, 0);
    // Full, and `b` has ended: it goes, the others stay.
    held.set('d', { until: 100, v: 'd' }, 20);
    expect(['a', 'b', 'c', 'd'].map((k) => held.get(k, 20)?.v)).toEqual(['a', undefined, 'c', 'd']);
    // Full, and none has ended: the oldest goes.
    held.set('e', { until: 100, v: 'e' }, 20);
    expect(['a', 'c', 'd', 'e'].map((k) => held.get(k, 20)?.v)).toEqual([undefined, 'c', 'd', 'e']);
    // Setting one again makes it the newest; an ended one is not given out.
    held.set('c', { until: 30, v: 'c2' }, 20);
    held.set('f', { until: 100, v: 'f' }, 20);
    expect(['c', 'd', 'e', 'f'].map((k) => held.get(k, 20)?.v)).toEqual([
      'c2',
      undefined,
      'e',
      'f',
    ]);
    expect(held.get('c', 30)).toBeUndefined();
    expect(held.size).toBe(2);
  });

  it('TC-PX-081 egress failing is passed on as it is, and not remembered', async () => {
    const t = setup();
    t.egress.fetch.mockRejectedValueOnce(new AppError(504, 'PROXY_TIMEOUT'));
    expect((await refusal(t.ask())).slice(0, 2)).toEqual([504, 'PROXY_TIMEOUT']);
    expect(await t.ask()).toBe('ya29.token-1');
  });
});
