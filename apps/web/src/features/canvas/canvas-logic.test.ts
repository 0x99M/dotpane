// Pane states (UI-BASIC §3.2, FR-05.4, FR-06.4), the --dash-* theme (TDD §6.5), FrameHost's
// HostApi over the web client, settings-panel geometry (FR-05.2) and props fields.
import { HostApiError } from '@dotpane/frame-host';
import { ThemeSchema } from '@dotpane/shared';
import { describe, expect, it } from 'vitest';

import { ApiClient, type FetchLike } from '../../lib/api/client.ts';
import { geometryError, withRect } from './geometry.ts';
import { createHostApi } from './host-api.ts';
import { missingSlots, paneState } from './pane-state.ts';
import { fromFieldText, toFieldText } from './props-form.ts';
import { DASH_TOKENS, dashTheme } from './theme.ts';

const slot = (required: boolean) => ({ label: 'T', hosts: ['api.example.com'], required });

describe('pane state', () => {
  const base = {
    versionNumber: 1,
    manifest: { secrets: { TOKEN: slot(true), OPTIONAL: slot(false) } },
    loadError: undefined,
    bindings: { TOKEN: 's1' },
    stopped: undefined,
  };

  it('in order: no version, load error, loading, needs binding, stopped, running', () => {
    expect(paneState({ ...base, versionNumber: null, loadError: 'x' })).toEqual({
      kind: 'no-version',
    });
    expect(paneState({ ...base, loadError: 'boom', manifest: undefined })).toEqual({
      kind: 'load-error',
      message: 'boom',
    });
    expect(paneState({ ...base, manifest: undefined })).toEqual({ kind: 'loading' });
    expect(paneState({ ...base, bindings: {}, stopped: 'x' })).toEqual({
      kind: 'needs-binding',
      slots: ['TOKEN'],
    });
    expect(paneState({ ...base, stopped: 'Error: x' })).toEqual({
      kind: 'stopped',
      message: 'Error: x',
    });
    expect(paneState(base)).toEqual({ kind: 'running' });
  });

  it('missing slots: required and unbound only, sorted', () => {
    expect(
      missingSlots({ secrets: { B: slot(true), A: slot(true), C: slot(false) } }, { B: 'x' }),
    ).toEqual(['A']);
    expect(missingSlots({ secrets: {} }, {})).toEqual([]);
  });
});

describe('theme', () => {
  it('maps the app tokens to --dash-* (TDD §6.5), skipping unset ones, valid for ThemeSchema', () => {
    const values: Record<string, string> = {
      '--color-bg': ' #f5f6f8 ',
      '--color-accent': '#2456d3',
      '--font-sans': 'x'.repeat(300),
    };
    const theme = dashTheme({ getPropertyValue: (name: string) => values[name] ?? '' });
    expect(theme).toEqual({
      '--dash-bg': '#f5f6f8',
      '--dash-accent': '#2456d3',
      '--dash-font': 'x'.repeat(200),
    });
    expect(ThemeSchema.safeParse(theme).success).toBe(true);
    expect(Object.keys(DASH_TOKENS).sort()).toEqual([
      '--dash-accent',
      '--dash-bg',
      '--dash-border',
      '--dash-font',
      '--dash-muted',
      '--dash-radius',
      '--dash-surface',
      '--dash-text',
    ]);
  });
});

describe('host api (dash.fetch and dash.storage over the web client)', () => {
  const ID = '01930000-0000-7000-8000-00000000000a';
  function hostApi(reply: (url: string, init: RequestInit) => Response | Promise<Response>) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch: FetchLike = (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(reply(url, init));
    };
    return { api: createHostApi(new ApiClient({ fetch })), calls };
  }
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const problem = (status: number, code: string) =>
    json(status, {
      type: 't',
      title: code,
      status,
      code,
      requestId: 'r',
      detail: `${code} detail`,
    });

  it('proxy posts the request and returns the response', async () => {
    const response = {
      status: 200,
      statusText: 'OK',
      headers: [],
      body: 'hi',
      bodyEncoding: 'text',
      fromCache: false,
      durationMs: 5,
    };
    const { api, calls } = hostApi(() => json(200, response));
    const request = {
      context: { type: 'instance' as const, instanceId: ID },
      request: {
        method: 'GET' as const,
        url: 'https://x.test/',
        headers: [],
        body: null,
        bodyEncoding: 'text' as const,
        cache: 0,
      },
    };
    expect(await api.proxy(request)).toEqual(response);
    expect(calls[0]?.url).toBe('/api/v1/proxy');
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual(request);
  });

  it('TC-PX-073 a call refused for a moment is sent again after the named wait; others reach the pane', async () => {
    const ok = {
      status: 200,
      statusText: 'OK',
      headers: [],
      body: 'hi',
      bodyEncoding: 'text',
      fromCache: false,
      durationMs: 5,
    };
    const limited = (seconds: number) => {
      const r = problem(429, 'RATE_LIMITED');
      r.headers.set('retry-after', String(seconds));
      return r;
    };
    const waits: number[] = [];
    const sleep = (ms: number) => {
      waits.push(ms);
      return Promise.resolve();
    };
    const request = {
      context: { type: 'instance' as const, instanceId: ID },
      request: {
        method: 'GET' as const,
        url: 'https://x.example/',
        headers: [],
        body: null,
        bodyEncoding: 'text' as const,
        cache: 0,
      },
    };
    const run = (replies: Response[]) => {
      const calls: string[] = [];
      const api = createHostApi(
        new ApiClient({
          fetch: (url) => {
            calls.push(url);
            return Promise.resolve(replies.shift() ?? json(200, ok));
          },
        }),
        sleep,
      );
      return { api, calls };
    };
    // Two refusals of a second each, then the answer: the pane gets the answer.
    const a = run([limited(1), limited(1)]);
    expect((await a.api.proxy(request)).body).toBe('hi');
    expect(a.calls).toHaveLength(3);
    expect(waits.length).toBe(2);
    expect(waits.every((w) => w >= 1000 && w <= 1200)).toBe(true);
    // A long wait (the minute's budget) or a fourth refusal reach the pane at once.
    const b = run([limited(40)]);
    await expect(b.api.proxy(request)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(b.calls).toHaveLength(1);
    const c = run([limited(1), limited(1), limited(1), limited(1)]);
    await expect(c.api.proxy(request)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(c.calls).toHaveLength(4);
  });

  it('TC-STO-010 storage calls refused for a moment are sent again too; a missing value is undefined (LR-88)', async () => {
    const limited = () => {
      const r = problem(429, 'RATE_LIMITED');
      r.headers.set('retry-after', '1');
      return r;
    };
    const replies = [
      limited(),
      json(200, { value: [1, 2] }),
      limited(),
      new Response(null, { status: 204 }),
      problem(404, 'NOT_FOUND'),
    ];
    const calls: string[] = [];
    const api = createHostApi(
      new ApiClient({
        fetch: (url) => {
          calls.push(url);
          return Promise.resolve(replies.shift() ?? json(200, {}));
        },
      }),
      () => Promise.resolve(),
    );
    expect(await api.storage.get(ID, 'log')).toEqual([1, 2]);
    await api.storage.set(ID, 'log', [1, 2, 3]);
    expect(await api.storage.get(ID, 'gone')).toBeUndefined();
    expect(calls).toHaveLength(5);
  });

  it('proxy failures become HostApiErrors with the api code; client-side ones become INTERNAL', async () => {
    const { api } = hostApi(() => problem(403, 'PROXY_HOST_NOT_ALLOWED'));
    const req = {
      context: { type: 'instance' as const, instanceId: ID },
      request: {
        method: 'GET' as const,
        url: 'https://x.test/',
        headers: [],
        body: null,
        bodyEncoding: 'text' as const,
        cache: 0,
      },
    };
    const error = await api.proxy(req).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HostApiError);
    expect(error).toMatchObject({
      code: 'PROXY_HOST_NOT_ALLOWED',
      message: 'PROXY_HOST_NOT_ALLOWED detail',
    });
    const down = createHostApi(new ApiClient({ fetch: () => Promise.reject(new TypeError('x')) }));
    await expect(down.proxy(req)).rejects.toMatchObject({ code: 'INTERNAL' });
    const weird = createHostApi(new ApiClient({ fetch: () => Promise.reject(new TypeError('x')) }));
    await expect(weird.storage.keys(ID)).rejects.toBeInstanceOf(HostApiError);
  });

  it('storage get/set/remove/keys; a missing key is undefined', async () => {
    const { api, calls } = hostApi((url, init) => {
      if (url.endsWith('/storage')) return json(200, { keys: ['a'] });
      if (url.endsWith('/missing')) return problem(404, 'NOT_FOUND');
      if (init.method === 'GET') return json(200, { value: { n: 1 } });
      return new Response(null, { status: 204 });
    });
    expect(await api.storage.get(ID, 'k')).toEqual({ n: 1 });
    expect(await api.storage.get(ID, 'missing')).toBeUndefined();
    await api.storage.set(ID, 'k', [1]);
    await api.storage.remove(ID, 'k');
    expect(await api.storage.keys(ID)).toEqual(['a']);
    expect(calls.map((c) => `${String(c.init.method)} ${c.url}`)).toEqual([
      `GET /api/v1/instances/${ID}/storage/k`,
      `GET /api/v1/instances/${ID}/storage/missing`,
      `PUT /api/v1/instances/${ID}/storage/k`,
      `DELETE /api/v1/instances/${ID}/storage/k`,
      `GET /api/v1/instances/${ID}/storage`,
    ]);
    expect(JSON.parse(calls[2]?.init.body as string)).toEqual({ value: [1] });
  });

  it('other storage errors are passed on with their code', async () => {
    const { api } = hostApi(() => problem(409, 'QUOTA_EXCEEDED'));
    await expect(api.storage.get(ID, 'k')).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' });
    await expect(api.storage.set(ID, 'k', 1)).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' });
    const thrower = createHostApi({
      call: () => Promise.reject(new Error('not an api error')),
    } as unknown as ApiClient);
    await expect(thrower.storage.remove(ID, 'k')).rejects.toThrow('not an api error');
  });
});

describe('settings panel geometry (FR-05.2)', () => {
  const items = [
    { i: 'a', x: 0, y: 0, w: 4, h: 2 },
    { i: 'b', x: 4, y: 0, w: 2, h: 2 },
  ];
  const bounds = { min: [2, 2], max: [6, 6] } as const;

  it('accepts a free spot and reports why others fail', () => {
    expect(geometryError(items, 'a', { x: 0, y: 2, w: 6, h: 2 }, 12, bounds)).toBeUndefined();
    expect(geometryError(items, 'a', { x: 2, y: 0, w: 4, h: 2 }, 12, bounds)).toBe(
      'Overlaps another pane.',
    );
    expect(geometryError(items, 'b', { x: 0, y: 0, w: 2, h: 2 }, 12, bounds)).toBe(
      'Overlaps another pane.',
    );
    expect(geometryError(items, 'a', { x: 10, y: 0, w: 4, h: 2 }, 12, bounds)).toBe(
      'Must fit within 12 columns.',
    );
    expect(geometryError(items, 'a', { x: 0, y: 4, w: 1, h: 2 }, 12, bounds)).toBe(
      'Minimum size is 2 × 2.',
    );
    expect(geometryError(items, 'a', { x: 0, y: 4, w: 7, h: 2 }, 12, bounds)).toBe(
      'Maximum size is 6 × 6.',
    );
    expect(geometryError(items, 'a', { x: 0, y: 4, w: 0, h: 2 }, 12, bounds)).toBe(
      'Width and height must be at least 1.',
    );
    expect(geometryError(items, 'zz', { x: 0, y: 4, w: 1, h: 1 }, 12, bounds)).toBe(
      'This pane is no longer on the canvas.',
    );
  });

  it('a move that keeps an out-of-bounds size is allowed (OQ-28)', () => {
    const big = [{ i: 'a', x: 0, y: 0, w: 8, h: 2 }];
    expect(geometryError(big, 'a', { x: 1, y: 0, w: 8, h: 2 }, 12, bounds)).toBeUndefined();
  });

  it('withRect replaces one item', () => {
    expect(withRect(items, 'b', { x: 0, y: 5, w: 1, h: 1 })).toEqual([
      items[0],
      { i: 'b', x: 0, y: 5, w: 1, h: 1 },
    ]);
  });
});

describe('props fields', () => {
  it('text ↔ values per type, with the api’s checks', () => {
    const num = { type: 'number' as const, label: 'N', min: 1, max: 10 };
    expect(fromFieldText('n', num, '5')).toEqual({ value: 5 });
    expect(fromFieldText('n', num, '')).toEqual({ error: 'Enter a number' });
    expect(fromFieldText('n', num, 'abc')).toEqual({ error: 'Enter a number' });
    expect(fromFieldText('n', num, '11')).toHaveProperty('error');
    expect(toFieldText(num, 5)).toBe('5');
    expect(toFieldText(num, undefined)).toBe('');

    const list = { type: 'string[]' as const, label: 'L' };
    expect(fromFieldText('l', list, 'a\nb')).toEqual({ value: ['a', 'b'] });
    expect(fromFieldText('l', list, '')).toEqual({ value: [] });
    expect(toFieldText(list, ['a', 'b'])).toBe('a\nb');
    expect(toFieldText(list, 'x')).toBe('');

    const flag = { type: 'boolean' as const, label: 'B' };
    expect(fromFieldText('b', flag, 'true')).toEqual({ value: true });
    expect(toFieldText(flag, false)).toBe('false');

    const choice = { type: 'select' as const, label: 'S', options: ['x', 'y'] };
    expect(fromFieldText('s', choice, 'y')).toEqual({ value: 'y' });
    expect(fromFieldText('s', choice, 'z')).toHaveProperty('error');

    const text = { type: 'string' as const, label: 'T' };
    expect(fromFieldText('t', text, 'hello')).toEqual({ value: 'hello' });
    expect(fromFieldText('t', text, 'x'.repeat(1001))).toHaveProperty('error');
    expect(toFieldText(text, null)).toBe('');
  });
});
