// InfisicalKeyProvider behaviour with a fake KMS (deterministic). The same behaviours run against a
// real Infisical in infisical-provider.kms.test.ts (TC-CR-013…019).
import { describe, expect, it } from 'vitest';

import { CryptoError } from './errors.ts';
import { InfisicalKeyProvider, KmsUnavailableError } from './infisical-provider.ts';

type Handler = (
  path: string,
  body: Record<string, unknown>,
  auth: string | undefined,
) => { status: number; json?: unknown } | 'network' | 'hang';

function fakeKms(handler: Handler) {
  const calls: string[] = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(url instanceof Request ? url.url : url.toString()).pathname;
    calls.push(path);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const out = handler(
      path,
      JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>,
      headers['authorization'],
    );
    if (out === 'network') throw new TypeError('fetch failed');
    if (out === 'hang') {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('timeout', 'TimeoutError'));
        });
      });
    }
    return new Response(JSON.stringify(out.json ?? {}), {
      status: out.status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { fetchFn, calls, logins: () => calls.filter((c) => c.endsWith('/login')).length };
}

/** A well-behaved KMS: "encrypt" base64-reverses, "decrypt" undoes it. */
const healthy: Handler = (path, body) => {
  if (path.endsWith('/login'))
    return { status: 200, json: { accessToken: 'tok', expiresIn: 3600, tokenType: 'Bearer' } };
  if (path.endsWith('/encrypt'))
    return { status: 200, json: { ciphertext: `c:${String(body['plaintext'])}` } };
  if (path.endsWith('/decrypt')) {
    const c = String(body['ciphertext']);
    // Real Infisical answers a tampered ciphertext with 500 "Something went wrong" (measured).
    return c.startsWith('c:')
      ? { status: 200, json: { plaintext: c.slice(2) } }
      : { status: 500, json: { message: 'Something went wrong' } };
  }
  return { status: 404 };
};

function provider(
  fetchFn: typeof fetch,
  extra: Partial<ConstructorParameters<typeof InfisicalKeyProvider>[0]> = {},
) {
  const sleeps: number[] = [];
  let now = 0;
  const p = new InfisicalKeyProvider({
    baseUrl: 'https://kms.example.org/',
    clientId: 'id',
    clientSecret: 'dp_test_secret_value_7f3a9c2e',
    keyId: 'key-1',
    fetch: fetchFn,
    now: () => now,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    random: () => (sleeps.length * 0.3) % 1,
    ...extra,
  });
  return { p, sleeps, advance: (ms: number) => (now += ms) };
}

describe('InfisicalKeyProvider (fake KMS)', () => {
  it('wraps and unwraps through encrypt/decrypt with a bearer token', async () => {
    const kms = fakeKms(healthy);
    const { p } = provider(kms.fetchFn);
    const dek = Buffer.alloc(32, 9);
    const wrapped = await p.wrap(dek);
    expect((await p.unwrap(wrapped, 'key-1')).equals(dek)).toBe(true);
    expect(kms.calls).toEqual([
      '/api/v1/auth/universal-auth/login',
      '/api/v1/kms/keys/key-1/encrypt',
      '/api/v1/kms/keys/key-1/decrypt',
    ]);
  });

  it('caches the token until 60 s before expiry, then logs in again (one login for concurrent calls)', async () => {
    const kms = fakeKms(healthy);
    const { p, advance } = provider(kms.fetchFn);
    await Promise.all([p.wrap(Buffer.alloc(1)), p.wrap(Buffer.alloc(1)), p.wrap(Buffer.alloc(1))]);
    expect(kms.logins()).toBe(1);
    advance(3_539_000);
    await p.wrap(Buffer.alloc(1));
    expect(kms.logins()).toBe(1);
    advance(2_000); // now within 60 s of expiry
    await p.wrap(Buffer.alloc(1));
    expect(kms.logins()).toBe(2);
  });

  it('logs in again once on 401', async () => {
    let first = true;
    const kms = fakeKms((path, body, auth) => {
      if (path.endsWith('/encrypt') && first) {
        first = false;
        return { status: 401 };
      }
      return healthy(path, body, auth);
    });
    const { p } = provider(kms.fetchFn);
    await p.wrap(Buffer.alloc(1));
    expect(kms.logins()).toBe(2);
  });

  it('retries 5xx and network errors twice with jittered backoff', async () => {
    let failures = 2;
    const kms = fakeKms((path, body, auth) => {
      if (path.endsWith('/encrypt') && failures > 0) {
        failures -= 1;
        return failures === 1 ? { status: 503 } : 'network';
      }
      return healthy(path, body, auth);
    });
    const { p, sleeps } = provider(kms.fetchFn);
    await expect(p.wrap(Buffer.alloc(1))).resolves.toBeTypeOf('string');
    expect(sleeps).toHaveLength(2);
    expect(sleeps[0]).not.toBe(sleeps[1]);
    expect(p.breaker.failures).toBe(0);
  });

  it('gives up after 3 attempts with KMS_UNAVAILABLE, and never echoes the client secret', async () => {
    const kms = fakeKms((path, body, auth) =>
      path.endsWith('/encrypt') ? { status: 502 } : healthy(path, body, auth),
    );
    const { p } = provider(kms.fetchFn);
    const error = await p.wrap(Buffer.alloc(1)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KmsUnavailableError);
    expect((error as KmsUnavailableError).code).toBe('KMS_UNAVAILABLE');
    expect(String(error)).not.toContain('dp_test_secret_value_7f3a9c2e');
    expect(kms.calls.filter((c) => c.endsWith('/encrypt'))).toHaveLength(3);
  });

  it('does not retry or trip the breaker on 4xx (e.g. unknown key → 404)', async () => {
    const kms = fakeKms((path, body, auth) =>
      path.includes('/unknown/') ? { status: 404 } : healthy(path, body, auth),
    );
    const { p } = provider(kms.fetchFn);
    const error = await p.unwrap('c:AA==', 'unknown').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CryptoError);
    expect(error).not.toBeInstanceOf(KmsUnavailableError);
    expect(kms.calls.filter((c) => c.endsWith('/decrypt'))).toHaveLength(1);
    expect(p.breaker).toEqual({ state: 'closed', failures: 0 });
  });

  it('a tampered ciphertext (500 from a healthy KMS) is a typed error and never opens the breaker', async () => {
    const kms = fakeKms(healthy);
    const { p } = provider(kms.fetchFn);
    for (let i = 0; i < 8; i += 1) {
      const error = await p.unwrap('tampered', 'key-1').catch((e: unknown) => e);
      expect(error).toBeInstanceOf(CryptoError);
      expect(error).not.toBeInstanceOf(KmsUnavailableError);
    }
    expect(p.breaker).toEqual({ state: 'closed', failures: 0 });
    await expect(p.wrap(Buffer.alloc(1))).resolves.toBeTypeOf('string'); // everyone else unaffected
  });

  it('a 5xx on decrypt during a real outage is KMS_UNAVAILABLE (the canary fails too)', async () => {
    const kms = fakeKms((path, body, auth) =>
      path.endsWith('/login') ? healthy(path, body, auth) : { status: 503 },
    );
    const { p } = provider(kms.fetchFn, { retries: 0 });
    await expect(p.unwrap('c:AA==', 'key-1')).rejects.toBeInstanceOf(KmsUnavailableError);
    expect(p.breaker.failures).toBeGreaterThanOrEqual(1);
  });

  it('opens the breaker after 5 failed operations, fails fast for 10 s, then half-opens', async () => {
    let up = false;
    const kms = fakeKms((path, body, auth) =>
      up || path.endsWith('/login') ? healthy(path, body, auth) : 'network',
    );
    const { p, advance } = provider(kms.fetchFn, { retries: 0 });
    for (let i = 0; i < 5; i += 1)
      await expect(p.wrap(Buffer.alloc(1))).rejects.toBeInstanceOf(KmsUnavailableError);
    expect(p.breaker.state).toBe('open');
    const before = kms.calls.length;
    await expect(p.wrap(Buffer.alloc(1))).rejects.toThrow(/circuit open/);
    expect(kms.calls.length).toBe(before); // no network while open
    advance(10_001);
    expect(p.breaker.state).toBe('half-open');
    up = true;
    await expect(p.wrap(Buffer.alloc(1))).resolves.toBeTypeOf('string');
    expect(p.breaker).toEqual({ state: 'closed', failures: 0 });
  });

  it('a failed half-open call re-opens the breaker', async () => {
    const kms = fakeKms((path, body, auth) =>
      path.endsWith('/login') ? healthy(path, body, auth) : 'network',
    );
    const { p, advance } = provider(kms.fetchFn, { retries: 0 });
    for (let i = 0; i < 5; i += 1) await p.wrap(Buffer.alloc(1)).catch(() => undefined);
    advance(10_001);
    await expect(p.wrap(Buffer.alloc(1))).rejects.toBeInstanceOf(KmsUnavailableError);
    expect(p.breaker.state).toBe('open');
  });

  it('times out a hanging KMS after timeoutMs', async () => {
    const kms = fakeKms((path, body, auth) =>
      path.endsWith('/encrypt') ? 'hang' : healthy(path, body, auth),
    );
    const { p } = provider(kms.fetchFn, { retries: 0, timeoutMs: 30 });
    const t0 = performance.now();
    await expect(p.wrap(Buffer.alloc(1))).rejects.toBeInstanceOf(KmsUnavailableError);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(p.breaker.failures).toBe(1);
  });

  it('reports health from the ability to log in, and surfaces failed logins as KMS_UNAVAILABLE', async () => {
    expect(await provider(fakeKms(healthy).fetchFn).p.health()).toBe(true);
    const down = provider(
      fakeKms((path) =>
        path.endsWith('/login') ? { status: 401, json: { message: 'bad creds' } } : { status: 500 },
      ).fetchFn,
      { retries: 0 },
    ).p;
    expect(await down.health()).toBe(false);
    await expect(down.wrap(Buffer.alloc(1))).rejects.toThrow(/login failed/);
  });

  it('works with its defaults (real clock, real backoff sleep)', async () => {
    let failures = 1;
    const kms = fakeKms((path, body, auth) => {
      if (path.endsWith('/encrypt') && failures > 0) {
        failures -= 1;
        return { status: 503 };
      }
      return healthy(path, body, auth);
    });
    const p = new InfisicalKeyProvider({
      baseUrl: 'https://kms.example.org',
      clientId: 'id',
      clientSecret: 's',
      keyId: 'key-1',
      fetch: kms.fetchFn,
    });
    await expect(p.wrap(Buffer.alloc(1))).resolves.toBeTypeOf('string');
    expect(p.breaker).toEqual({ state: 'closed', failures: 0 });
  });

  it('rejects malformed KMS responses', async () => {
    const kms = fakeKms((path, body, auth) =>
      path.endsWith('/login')
        ? healthy(path, body, auth)
        : { status: 200, json: { unexpected: true } },
    );
    const { p } = provider(kms.fetchFn);
    await expect(p.wrap(Buffer.alloc(1))).rejects.toThrow(/no ciphertext/);
    await expect(p.unwrap('x', 'key-1')).rejects.toThrow(/no plaintext/);
  });
});
