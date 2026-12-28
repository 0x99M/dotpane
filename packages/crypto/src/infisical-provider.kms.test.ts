// KMS contract against a real Infisical (TEST-PLAN §3.4: TC-CR-013…017, 019; gate G5).
// Run through `pnpm test:kms`, which creates the fixture described in DP_KMS_ENV and removes it after.
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

import { CryptoError } from './errors.ts';
import { InfisicalKeyProvider, KmsUnavailableError } from './infisical-provider.ts';

interface KmsEnv {
  url: string;
  keyId: string;
  api: { clientId: string; clientSecret: string };
  shortTtl: { clientId: string; clientSecret: string };
}

let env: KmsEnv;

beforeAll(() => {
  const path = process.env['DP_KMS_ENV'];
  if (path === undefined)
    throw new Error('DP_KMS_ENV is not set: run the KMS contract through `pnpm test:kms`');
  env = JSON.parse(readFileSync(path, 'utf8')) as KmsEnv;
});

const realFetch = globalThis.fetch.bind(globalThis);

/** Real fetch with KMS-call faults injected; login always goes through. */
function faulty(fault: (kmsCallIndex: number) => 'pass' | 'http503' | 'network' | 'hang') {
  let kmsCalls = 0;
  const log: string[] = [];
  const fetchFn = ((url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(url instanceof Request ? url.url : url.toString()).pathname;
    log.push(path);
    if (path.endsWith('/login')) return realFetch(url, init);
    const mode = fault(kmsCalls);
    kmsCalls += 1;
    if (mode === 'http503') return Promise.resolve(new Response('{}', { status: 503 }));
    if (mode === 'network') return Promise.reject(new TypeError('fetch failed'));
    if (mode === 'hang') {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('timeout', 'TimeoutError'));
        });
      });
    }
    return realFetch(url, init);
  }) as typeof fetch;
  return { fetchFn, log };
}

function make(extra: Partial<ConstructorParameters<typeof InfisicalKeyProvider>[0]> = {}) {
  return new InfisicalKeyProvider({ baseUrl: env.url, keyId: env.keyId, ...env.api, ...extra });
}

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

describe('InfisicalKeyProvider against a real Infisical (G5)', () => {
  it('TC-CR-013 wraps and unwraps a 32-byte data key; health is true', async () => {
    const p = make();
    const dek = randomBytes(32);
    const wrapped = await p.wrap(dek);
    expect(wrapped).not.toContain(dek.toString('base64'));
    expect((await p.unwrap(wrapped, env.keyId)).equals(dek)).toBe(true);
    expect(await p.health()).toBe(true);
  });

  it(
    'TC-CR-014 caches the token and refreshes it 60 s before expiry (70 s TTL identity)',
    { timeout: 60_000 },
    async () => {
      const counter = faulty(() => 'pass');
      const p = make({ ...env.shortTtl, fetch: counter.fetchFn });
      const logins = () => counter.log.filter((l) => l.endsWith('/login')).length;
      await p.wrap(randomBytes(32));
      await wait(5_000);
      await p.wrap(randomBytes(32));
      expect(logins()).toBe(1); // t = 5 s: still cached
      await wait(10_000);
      await p.wrap(randomBytes(32));
      expect(logins()).toBe(2); // t = 15 s: inside the 60 s margin of a 70 s token
    },
  );

  it('TC-CR-015 retries 5xx with jitter and succeeds on attempt 3', async () => {
    const sleeps: number[] = [];
    const faults = faulty((i) => (i < 2 ? 'http503' : 'pass'));
    const p = make({
      fetch: faults.fetchFn,
      sleep: (ms) => {
        sleeps.push(ms);
        return wait(ms);
      },
    });
    const dek = randomBytes(32);
    expect((await p.unwrap(await p.wrap(dek), env.keyId)).equals(dek)).toBe(true);
    expect(faults.log.filter((l) => l.endsWith('/encrypt'))).toHaveLength(3);
    expect(sleeps).toHaveLength(2);
    expect(sleeps[0]).not.toBe(sleeps[1]);
  });

  it('TC-CR-016 the breaker opens after 5 failures, fails fast for 10 s, then closes on success', async () => {
    let now = Date.now();
    let down = true;
    const faults = faulty(() => (down ? 'network' : 'pass'));
    const p = make({ fetch: faults.fetchFn, retries: 0, now: () => now });
    for (let i = 0; i < 5; i += 1)
      await expect(p.wrap(randomBytes(32))).rejects.toBeInstanceOf(KmsUnavailableError);
    expect(p.breaker.state).toBe('open');
    const calls = faults.log.length;
    await expect(p.wrap(randomBytes(32))).rejects.toThrow(/circuit open/);
    expect(faults.log.length).toBe(calls);
    now += 10_001;
    down = false;
    await expect(p.wrap(randomBytes(32))).resolves.toBeTypeOf('string');
    expect(p.breaker).toEqual({ state: 'closed', failures: 0 });
  });

  it(
    'TC-CR-017 a hanging KMS times out after 3 s per attempt and counts towards the breaker',
    { timeout: 20_000 },
    async () => {
      const p = make({ fetch: faulty(() => 'hang').fetchFn, retries: 0 });
      await p.health(); // log in first so only the KMS call is timed
      const t0 = performance.now();
      await expect(p.wrap(randomBytes(32))).rejects.toBeInstanceOf(KmsUnavailableError);
      const elapsed = performance.now() - t0;
      expect(elapsed).toBeGreaterThanOrEqual(2_900);
      expect(elapsed).toBeLessThan(6_000);
      expect(p.breaker.failures).toBe(1);
    },
  );

  it('TC-CR-019 a tampered ciphertext or an unknown key id is a typed error, not an outage', async () => {
    const p = make();
    const wrapped = await p.wrap(randomBytes(32));
    const tampered = wrapped.slice(0, -6) + (wrapped.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA');
    for (const [ciphertext, keyId] of [
      [tampered, env.keyId],
      [wrapped, randomUUID()],
    ] as const) {
      const error = await p.unwrap(ciphertext, keyId).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(CryptoError);
      expect(error).not.toBeInstanceOf(KmsUnavailableError);
    }
    expect(p.breaker.failures).toBe(0);
  });
});
