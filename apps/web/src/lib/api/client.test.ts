// The browser api client: CSRF headers (SEC-13), path building, problem+json errors, and
// response validation against the shared schemas (TC-RT-003's client side).
import { describe, expect, it, vi } from 'vitest';

import {
  ApiClient,
  ApiError,
  buildPath,
  errorMessage,
  type FetchLike,
  isApiError,
} from './client.ts';
import { endpoints } from './endpoints.ts';

const ID = '01930000-0000-7000-8000-00000000000a';

interface Seen {
  url: string;
  init: RequestInit;
}

function client(reply: (seen: Seen) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  const fetch: FetchLike = (url, init) => {
    seen.push({ url, init });
    return Promise.resolve(reply({ url, init }));
  };
  return { api: new ApiClient({ fetch }), seen };
}

const json = (status: number, body: unknown, type = 'application/json') =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': type } });

const problem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  json(
    status,
    { type: 'about:blank', title: code, status, code, requestId: 'r1', ...extra },
    'application/problem+json',
  );

const canvas = {
  id: ID,
  name: 'A',
  kind: 'dashboard',
  columns: 12,
  cellHeight: 40,
  position: 0,
  instanceCount: 0,
  layoutVersion: 0,
};

describe('ApiClient', () => {
  it('GET: same-origin /api path, client header, no body or content-type', async () => {
    const { api, seen } = client(() => json(200, [canvas]));
    expect(await api.call(endpoints.listCanvases)).toEqual([canvas]);
    const [call] = seen;
    expect(call?.url).toBe('/api/v1/canvases');
    expect(call?.init.method).toBe('GET');
    expect(call?.init.credentials).toBe('same-origin');
    expect(call?.init.body).toBeUndefined();
    expect(call?.init.headers).toEqual({ accept: 'application/json', 'x-dotpane-client': 'web' });
  });

  it('non-GET: JSON body and content-type (SEC-13); empty body is {}', async () => {
    const { api, seen } = client(() => new Response(null, { status: 204 }));
    await expect(api.call(endpoints.logout)).resolves.toBeUndefined();
    expect(seen[0]?.init.body).toBe('{}');
    expect(seen[0]?.init.headers).toMatchObject({
      'content-type': 'application/json',
      'x-dotpane-client': 'web',
    });
    await api.call(endpoints.deleteMe, { body: { confirm: 'a@b.co' } });
    expect(seen[1]?.init.body).toBe('{"confirm":"a@b.co"}');
    expect(seen[1]?.init.method).toBe('DELETE');
  });

  it('fills and encodes path parameters, adds the query', async () => {
    const { api, seen } = client(() => new Response(null, { status: 204 }));
    await api.call(endpoints.storageDelete, { params: { id: ID, key: 'a/b c' } });
    expect(seen[0]?.url).toBe(`/api/v1/instances/${ID}/storage/a%2Fb%20c`);
    await api.call(endpoints.deleteSecret, { params: { id: ID }, query: { confirm: 'true' } });
    expect(seen[1]?.url).toBe(`/api/v1/secrets/${ID}?confirm=true`);
  });

  it('a custom base url and abort signal are passed through', async () => {
    const seen: Seen[] = [];
    const api = new ApiClient({
      baseUrl: 'http://web.test/api',
      fetch: (url, init) => {
        seen.push({ url, init });
        return Promise.resolve(json(200, [canvas]));
      },
    });
    const controller = new AbortController();
    await api.call(endpoints.listCanvases, { signal: controller.signal });
    expect(seen[0]?.url).toBe('http://web.test/api/v1/canvases');
    expect(seen[0]?.init.signal).toBe(controller.signal);
  });

  it('defaults to the global fetch', async () => {
    const fetch = vi.fn(() => Promise.resolve(json(200, [])));
    vi.stubGlobal('fetch', fetch);
    try {
      expect(await new ApiClient().call(endpoints.listPanes)).toEqual([]);
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('buildPath refuses a missing parameter', () => {
    expect(() => buildPath('/v1/canvases/:id', {})).toThrow('missing path parameter "id"');
    expect(() => buildPath('/v1/canvases/:id', undefined)).toThrow(TypeError);
    expect(buildPath('/v1/panes/:id/versions/:number', { id: 'p', number: 3 })).toBe(
      '/v1/panes/p/versions/3',
    );
    // LR-57: a part of only dots is encoded, so the browser can't resolve it away.
    for (const [key, part] of [
      ['..', '%2E%2E'],
      ['.', '%2E'],
      ['a..b', 'a..b'],
    ] as const)
      expect(buildPath('/v1/instances/:id/storage/:key', { id: 'i', key })).toBe(
        `/v1/instances/i/storage/${part}`,
      );
  });

  it('problem+json errors become ApiErrors with code, detail and extra fields', async () => {
    const { api } = client(() =>
      problem(409, 'PANE_IN_USE', {
        detail: 'Used on 1 canvas.',
        canvases: [{ id: ID, name: 'Home' }],
      }),
    );
    const error = await api
      .call(endpoints.deletePane, { params: { id: ID } })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    const e = error as ApiError;
    expect([e.status, e.code, e.message, e.requestId]).toEqual([
      409,
      'PANE_IN_USE',
      'Used on 1 canvas.',
      'r1',
    ]);
    expect(e.problem?.canvases).toEqual([{ id: ID, name: 'Home' }]);
    expect(isApiError(e)).toBe(true);
    expect(isApiError(e, 'PANE_IN_USE')).toBe(true);
    expect(isApiError(e, 'NOT_FOUND')).toBe(false);
    expect(isApiError(new Error('x'))).toBe(false);
  });

  it('a problem without detail uses its title', async () => {
    const { api } = client(() => problem(404, 'NOT_FOUND'));
    await expect(api.call(endpoints.getCanvas, { params: { id: ID } })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'NOT_FOUND',
    });
  });

  it('errors that are not problems: 401 → UNAUTHENTICATED, otherwise INTERNAL', async () => {
    const unauth = client(() => new Response('nope', { status: 401 }));
    await expect(unauth.api.call(endpoints.me)).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHENTICATED',
    });
    const proxyDown = client(() => new Response('Internal Server Error', { status: 500 }));
    await expect(proxyDown.api.call(endpoints.me)).rejects.toMatchObject({
      status: 500,
      code: 'INTERNAL',
      problem: undefined,
    });
  });

  it('network failures → NETWORK_ERROR; an abort is rethrown as is', async () => {
    const down = new ApiClient({ fetch: () => Promise.reject(new TypeError('fetch failed')) });
    await expect(down.call(endpoints.me)).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
    });

    const controller = new AbortController();
    controller.abort();
    const abortError = new DOMException('aborted', 'AbortError');
    const aborted = new ApiClient({ fetch: () => Promise.reject(abortError) });
    await expect(aborted.call(endpoints.me, { signal: controller.signal })).rejects.toBe(
      abortError,
    );
  });

  it('a reply that does not match the schema is INVALID_RESPONSE, naming the path', async () => {
    const { api } = client(() => json(200, [{ ...canvas, position: -1 }]));
    const error = (await api.call(endpoints.listCanvases).catch((e: unknown) => e)) as ApiError;
    expect(error.code).toBe('INVALID_RESPONSE');
    expect(error.message).toContain('GET /v1/canvases');
    expect(error.message).toContain('0.position');

    const extra = client(() => json(200, { ...canvas, secretValue: 'x' }));
    await expect(extra.api.call(endpoints.getCanvas, { params: { id: ID } })).rejects.toMatchObject(
      { code: 'INVALID_RESPONSE' },
    );

    const notJson = client(() => new Response('<html>', { status: 200 }));
    await expect(notJson.api.call(endpoints.me)).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      message: 'The server sent an invalid reply.',
    });
  });
});

describe('errorMessage', () => {
  it('prefers the api detail, then a sentence per code', () => {
    const withDetail = new ApiError(400, 'VALIDATION_FAILED', 'x', {
      type: 't',
      title: 't',
      status: 400,
      code: 'VALIDATION_FAILED',
      requestId: 'r',
      detail: 'Name is too long.',
    });
    expect(errorMessage(withDetail)).toBe('Name is too long.');
    expect(errorMessage(new ApiError(0, 'NETWORK_ERROR', 'm'))).toBe(
      'Could not reach Dotpane. Check your connection.',
    );
    expect(errorMessage(new ApiError(429, 'RATE_LIMITED', 'm'))).toBe(
      'Too many requests. Wait a moment and try again.',
    );
    expect(errorMessage(new ApiError(404, 'NOT_FOUND', 'Not here'))).toBe('Not here');
    expect(errorMessage(new Error('boom'))).toBe('Something went wrong. Try again.');
  });
});
