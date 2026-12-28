import type { LookupAddress } from 'node:dns';
import { describe, expect, it } from 'vitest';

import { decodersFor, FetchFailure, performFetch, pinnedLookup } from './fetch.ts';

const HOST = 'api.example.com';
const request = (overrides = {}) => ({
  requestId: 'r',
  method: 'GET' as const,
  url: `https://${HOST}/x`,
  headers: [],
  body: null,
  allowedHosts: [HOST],
  timeoutMs: 5000,
  maxResponseBytes: 1024,
  ...overrides,
});

async function failure(promise: Promise<unknown>): Promise<FetchFailure> {
  try {
    await promise;
  } catch (e) {
    if (e instanceof FetchFailure) return e;
    throw e;
  }
  throw new Error('expected a FetchFailure');
}

describe('pinnedLookup', () => {
  it('answers only for the vetted host, in both callback shapes', () => {
    const lookup = pinnedLookup(HOST, '2606:4700::1');
    const results: unknown[] = [];
    lookup(HOST, { all: true }, (err, addresses) => results.push([err, addresses]));
    lookup(HOST, {}, (err, address, family) => results.push([err, address, family]));
    lookup('evil.example.com', {}, (err) => results.push(err?.code));
    expect(results).toEqual([
      [null, [{ address: '2606:4700::1', family: 6 } satisfies LookupAddress]],
      [null, '2606:4700::1', 6],
      'EPINNED',
    ]);
  });
});

describe('decodersFor', () => {
  it('decodes known codings in reverse order and refuses unknown or long chains', () => {
    expect(decodersFor(undefined)).toEqual([]);
    expect(decodersFor('identity')).toEqual([]);
    expect(decodersFor(['gzip', 'br'])).toHaveLength(2);
    expect(decodersFor('x-gzip, deflate')).toHaveLength(2);
    expect(decodersFor('zstd')).toBeUndefined();
    expect(decodersFor('gzip, gzip, gzip, gzip')).toBeUndefined();
  });
});

describe('performFetch DNS handling', () => {
  it('the total timeout wins over a slower DNS timeout', async () => {
    const f = await failure(
      performFetch(request({ timeoutMs: 100 }), { resolve: () => new Promise(() => undefined) }),
    );
    expect([f.code, f.status]).toEqual(['PROXY_TIMEOUT', 504]);
  });

  it('an empty answer or an error without a code is PROXY_DNS_FAILED', async () => {
    const empty = await failure(performFetch(request(), { resolve: () => Promise.resolve([]) }));
    expect([empty.code, empty.reason]).toEqual(['PROXY_DNS_FAILED', 'no_addresses']);
    const odd = await failure(
      performFetch(request(), { resolve: () => Promise.reject(new Error('boom')) }),
    );
    expect([odd.code, odd.reason]).toEqual(['PROXY_DNS_FAILED', 'dns_error']);
  });

  it('a public address is dialled on port 443 by default', async () => {
    // Nothing listens on 127.0.0.1:443 in tests, so the connection is refused.
    const f = await failure(
      performFetch(request(), {
        resolve: () => Promise.resolve([{ address: '127.0.0.1', family: 4 }]),
        classify: () => 'public',
      }),
    );
    expect([f.code, f.address]).toEqual(['PROXY_UPSTREAM_ERROR', '127.0.0.1']);
  });
});
