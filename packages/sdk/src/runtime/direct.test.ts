// TC-RT-040…042 (SEC-27): when a dash.fetch goes directly from the browser, and that anything
// with a secret, or anything the browser can't do, goes to the proxy instead.
import type { FetchParams } from '@dotpane/shared';
import { describe, expect, it, vi } from 'vitest';

import { createDash } from './dash.ts';
import { DirectCache, hostMatches, hostsFromSearch, isDirect, tryDirect } from './direct.ts';
import type { RpcClient } from './rpc.ts';

const params = (over: Partial<FetchParams> = {}): FetchParams => ({
  url: 'https://api.coingecko.com/v3/price',
  method: 'GET',
  headers: [],
  bodyEncoding: 'text',
  cache: 0,
  ...over,
});
const HOSTS = ['api.coingecko.com', '*.open-meteo.com'];

describe('TC-RT-040 which calls go directly (SEC-27)', () => {
  it('reads the hosts from the frame URL', () => {
    expect(hostsFromSearch('?net=api.coingecko.com%2C*.open-meteo.com')).toEqual(HOSTS);
    expect(hostsFromSearch('')).toEqual([]);
    expect(hostsFromSearch('?net=')).toEqual([]);
  });

  it('matches hosts as the proxy does: exact, or one label under a wildcard', () => {
    expect(hostMatches('API.coingecko.com', HOSTS)).toBe(true);
    expect(hostMatches('api.open-meteo.com', HOSTS)).toBe(true);
    expect(hostMatches('a.b.open-meteo.com', HOSTS)).toBe(false);
    expect(hostMatches('open-meteo.com', HOSTS)).toBe(false);
    expect(hostMatches('evil.com', HOSTS)).toBe(false);
  });

  it('only a secret-free GET over https to an allowed host', () => {
    expect(isDirect(params(), HOSTS)).toBe(true);
    for (const over of [
      { method: 'POST' as const },
      { body: '{}' },
      { url: 'https://api.coingecko.com/v3/price?key={{secrets.CG_KEY}}' },
      { headers: [['x-api-key', '{{ secrets.CG_KEY }}']] as [string, string][] },
      // FR-07.9: a Basic placeholder needs the proxy too.
      { headers: [['authorization', 'Basic {{basic:CG_USER:CG_KEY}}']] as [string, string][] },
      { headers: [['authorization', 'Basic {{ basic:bad']] as [string, string][] },
      // FR-07.10: so does a Google token placeholder, well formed or not.
      {
        headers: [['authorization', 'Bearer {{google:G_KEY:webmasters.readonly}}']] as [
          string,
          string,
        ][],
      },
      { headers: [['authorization', 'Bearer {{ google:bad']] as [string, string][] },
      { url: 'http://api.coingecko.com/v3/price' },
      { url: 'https://api.coingecko.com:8443/v3/price' },
      { url: 'https://user:pw@api.coingecko.com/v3/price' },
      { url: 'https://other.example.org/v3/price' },
      { url: 'not a url' },
    ])
      expect(isDirect(params(over), HOSTS), JSON.stringify(over)).toBe(false);
    expect(isDirect(params(), [])).toBe(false);
  });
});

describe('TC-RT-041 a direct call, and when it gives way to the proxy', () => {
  const answer = (body: BodyInit, init: ResponseInit = {}) =>
    vi.fn(() => Promise.resolve(new Response(body, { status: 200, ...init })));

  it('returns the answer as the proxy would, with the browser’s own fetch options', async () => {
    const fetch = answer('{"usd":1}', { headers: { 'content-type': 'application/json' } });
    const r = await tryDirect({ hosts: HOSTS, fetch, now: () => 0 }, params(), new DirectCache());
    expect(r).toMatchObject({
      status: 200,
      body: '{"usd":1}',
      bodyEncoding: 'text',
      fromCache: false,
    });
    expect(r?.headers).toContainEqual(['content-type', 'application/json']);
    expect(fetch).toHaveBeenCalledWith(
      'https://api.coingecko.com/v3/price',
      expect.objectContaining({
        method: 'GET',
        credentials: 'omit',
        mode: 'cors',
        referrerPolicy: 'no-referrer',
      }),
    );
    // Binary answers come back base64-encoded.
    const bin = await tryDirect(
      { hosts: HOSTS, fetch: answer(new Uint8Array([0xff, 0xfe, 0x00])), now: () => 0 },
      params(),
      new DirectCache(),
    );
    expect(bin).toMatchObject({ bodyEncoding: 'base64', body: '//4A' });
  });

  it('gives way to the proxy: refused by the browser, limited, too big, or with a secret', async () => {
    const cors = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    const d = (fetch: typeof globalThis.fetch) => ({ hosts: HOSTS, fetch, now: () => 0 });
    expect(await tryDirect(d(cors), params(), new DirectCache())).toBeUndefined();
    expect(
      await tryDirect(d(answer('slow down', { status: 429 })), params(), new DirectCache()),
    ).toBeUndefined();
    expect(
      await tryDirect(d(answer(new Uint8Array(2 * 1024 * 1024 + 1))), params(), new DirectCache()),
    ).toBeUndefined();
    const never = vi.fn();
    expect(
      await tryDirect(
        d(never),
        params({ headers: [['authorization', 'Bearer {{secrets.TOKEN}}']] }),
        new DirectCache(),
      ),
    ).toBeUndefined();
    expect(never).not.toHaveBeenCalled();
    // An API error is the API's answer, not a reason to ask again.
    expect(
      (await tryDirect(d(answer('down', { status: 503 })), params(), new DirectCache()))?.status,
    ).toBe(503);
  });

  it('TC-RT-042 keeps 200s for the pane’s `cache` seconds', async () => {
    let now = 0;
    const fetch = answer('1');
    const d = { hosts: HOSTS, fetch, now: () => now };
    const cache = new DirectCache();
    expect((await tryDirect(d, params({ cache: 30 }), cache))?.fromCache).toBe(false);
    expect((await tryDirect(d, params({ cache: 30 }), cache))?.fromCache).toBe(true);
    now = 31_000;
    expect((await tryDirect(d, params({ cache: 30 }), cache))?.fromCache).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('TC-RT-043 dash.fetch: directly when it can, through the proxy otherwise', () => {
  it('uses the direct answer, and the proxy for secrets and refused calls', async () => {
    const proxied = {
      status: 200,
      statusText: 'OK',
      headers: [],
      body: 'via proxy',
      bodyEncoding: 'text',
      fromCache: false,
    };
    const rpc = { call: vi.fn(() => Promise.resolve(proxied)), send: vi.fn() };
    let refuse = false;
    const fetch = vi.fn(() =>
      refuse
        ? Promise.reject(new TypeError('CORS'))
        : Promise.resolve(new Response('direct', { status: 200 })),
    );
    const { dash } = createDash(
      {
        props: {},
        theme: {},
        size: { cols: 2, rows: 2, width: 200, height: 100 },
        visible: true,
        minRefreshSeconds: 15,
      },
      rpc as unknown as RpcClient,
      { report: vi.fn(), warn: vi.fn() },
      { hosts: HOSTS, fetch, now: () => 0 },
    );
    expect(await (await dash.fetch('https://api.coingecko.com/v3/price')).text()).toBe('direct');
    expect(rpc.call).not.toHaveBeenCalled();
    expect(
      await (
        await dash.fetch('https://api.coingecko.com/v3/price', {
          headers: { 'x-cg-key': '{{secrets.CG_KEY}}' },
        })
      ).text(),
    ).toBe('via proxy');
    refuse = true;
    expect(await (await dash.fetch('https://api.coingecko.com/v3/price')).text()).toBe('via proxy');
    expect(rpc.call).toHaveBeenCalledTimes(2);
  });
});
