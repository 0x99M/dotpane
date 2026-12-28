// TC-RT-027…031 and the rest of the dash surface (TDD §6.5).
import { FRAME } from '@dotpane/shared/constants';
import { describe, expect, it } from 'vitest';

import { dashHarness, tick } from './testing.ts';

const fetchResult = {
  status: 200,
  statusText: 'OK',
  headers: [['content-type', 'text/plain']],
  body: 'hi',
  bodyEncoding: 'text',
  fromCache: false,
};

async function rejection(p: Promise<unknown>): Promise<DashError> {
  try {
    await p;
  } catch (e) {
    return e as DashError;
  }
  throw new Error('expected a rejection');
}

describe('dash.fetch', () => {
  it('TC-RT-028 normalises: header record → pairs, default GET, text body', async () => {
    const h = dashHarness();
    const p = h.dash.fetch('https://api.github.com/zen', {
      headers: { authorization: 'Bearer {{secrets.GITHUB_TOKEN}}', accept: 'text/plain' },
    });
    await tick();
    expect(h.last()).toMatchObject({
      method: 'fetch',
      params: {
        url: 'https://api.github.com/zen',
        method: 'GET',
        headers: [
          ['authorization', 'Bearer {{secrets.GITHUB_TOKEN}}'],
          ['accept', 'text/plain'],
        ],
        bodyEncoding: 'text',
        cache: 0,
      },
    });
    expect(h.last().params).not.toHaveProperty('body');
    h.ok(fetchResult);
    const res = await p;
    expect(res.status).toBe(200);
    await expect(res.text()).resolves.toBe('hi');
  });

  it('TC-RT-028 ArrayBuffer and typed-array bodies travel as base64; lower-case methods are accepted', async () => {
    const h = dashHarness();
    void h.dash.fetch('https://x.example.org/', {
      method: 'post' as 'POST',
      body: new Uint8Array([1, 2, 3]).buffer,
    });
    await tick();
    expect(h.last().params).toMatchObject({ method: 'POST', body: 'AQID', bodyEncoding: 'base64' });
    const view = new Uint8Array([9, 1, 2, 3, 9]).subarray(1, 4);
    void h.dash.fetch('https://x.example.org/', { method: 'PUT', body: view });
    await tick();
    expect(h.last().params).toMatchObject({ body: 'AQID', bodyEncoding: 'base64' });
    void h.dash.fetch('https://x.example.org/', { method: 'POST', body: 'text' });
    await tick();
    expect(h.last().params).toMatchObject({ body: 'text', bodyEncoding: 'text' });
    void h.dash.fetch('https://x.example.org/', { cache: 60 });
    await tick();
    expect(h.last().params).toMatchObject({ cache: 60 });
  });

  it('TC-RT-028 TRACE and cache with POST reject VALIDATION_FAILED without sending', async () => {
    const h = dashHarness();
    const trace = await rejection(
      h.dash.fetch('https://x.example.org/', { method: 'TRACE' as 'GET' }),
    );
    const cached = await rejection(
      h.dash.fetch('https://x.example.org/', { method: 'POST', cache: 10 }),
    );
    expect([trace.name, trace.code, cached.code]).toEqual([
      'DashError',
      'VALIDATION_FAILED',
      'VALIDATION_FAILED',
    ]);
    expect(h.rpcs()).toHaveLength(0);
  });

  it('TC-RT-028 a body over the frame cap rejects PROXY_REQUEST_TOO_LARGE before sending', async () => {
    const h = dashHarness();
    const big = new Uint8Array(230 * 1024).buffer; // ~307 KB as base64
    const error = await rejection(
      h.dash.fetch('https://x.example.org/', { method: 'POST', body: big }),
    );
    expect(error.code).toBe('PROXY_REQUEST_TOO_LARGE');
    expect(h.rpcs()).toHaveLength(0);
    // ~220 KB binary still fits (OQ-18).
    void h.dash.fetch('https://x.example.org/', {
      method: 'POST',
      body: new Uint8Array(220 * 1024).buffer,
    });
    await tick();
    expect(h.rpcs()).toHaveLength(1);
  });

  it('rejects malformed arguments from pane code', async () => {
    const h = dashHarness();
    const bad: [unknown, unknown][] = [
      [42, undefined],
      ['', undefined],
      ['https://x.example.org/', 'GET'],
      ['https://x.example.org/', { method: 1 }],
      ['https://x.example.org/', { headers: 'x' }],
      ['https://x.example.org/', { headers: { a: 1 } }],
      ['https://x.example.org/', { body: { a: 1 } }],
      ['https://x.example.org/', { cache: 1.5 }],
      ['https://x.example.org/', { cache: '5' }],
      ['https://x.example.org/', { cache: 3601 }],
    ];
    for (const [url, init] of bad) {
      const error = await rejection(
        (h.dash.fetch as (u: unknown, i: unknown) => Promise<unknown>)(url, init),
      );
      expect(error.code, JSON.stringify([url, init])).toBe('VALIDATION_FAILED');
    }
    expect(h.rpcs()).toHaveLength(0);
  });

  it('TC-RT-027 a proxy error rejects DashError{code}; an upstream 500 resolves ok:false', async () => {
    const h = dashHarness();
    const failing = h.dash.fetch('https://x.example.org/');
    await tick();
    h.fail('PROXY_HOST_NOT_ALLOWED', 'host not allowed');
    const error = await rejection(failing);
    expect(error).toBeInstanceOf(Error);
    expect([error.name, error.code, error.message]).toEqual([
      'DashError',
      'PROXY_HOST_NOT_ALLOWED',
      'host not allowed',
    ]);

    const upstream = h.dash.fetch('https://x.example.org/');
    await tick();
    h.ok({ ...fetchResult, status: 500, statusText: 'Internal Server Error' });
    const res = await upstream;
    expect([res.ok, res.status, res.statusText]).toEqual([false, 500, 'Internal Server Error']);
  });

  it('a malformed fetch result from the host rejects INTERNAL', async () => {
    const h = dashHarness();
    const p = h.dash.fetch('https://x.example.org/');
    await tick();
    h.ok({ status: 'nope' });
    expect((await rejection(p)).code).toBe('INTERNAL');
  });
});

describe('dash.storage', () => {
  it('TC-RT-031 get/set/remove/keys send the right RPCs; values JSON round-trip', async () => {
    const h = dashHarness();
    const set = h.dash.storage.set('k', { when: new Date(0), skip: undefined, n: [1, 'a'] });
    await tick();
    expect(h.last()).toMatchObject({
      method: 'storage.set',
      params: { key: 'k', value: { when: '1970-01-01T00:00:00.000Z', n: [1, 'a'] } },
    });
    h.ok();
    await expect(set).resolves.toBeUndefined();

    const get = h.dash.storage.get('k');
    await tick();
    expect(h.last()).toMatchObject({ method: 'storage.get', params: { key: 'k' } });
    h.ok({ n: 2 });
    await expect(get).resolves.toEqual({ n: 2 });

    const missing = h.dash.storage.get('nope');
    await tick();
    h.ok();
    await expect(missing).resolves.toBeUndefined();

    const remove = h.dash.storage.remove('k');
    await tick();
    expect(h.last()).toMatchObject({ method: 'storage.remove', params: { key: 'k' } });
    h.ok();
    await remove;

    const keys = h.dash.storage.keys();
    await tick();
    expect(h.last()).toMatchObject({ method: 'storage.keys', params: {} });
    h.ok(['a', 7, 'b']);
    await expect(keys).resolves.toEqual(['a', 'b']);
    const none = h.dash.storage.keys();
    await tick();
    h.ok({});
    await expect(none).resolves.toEqual([]);
  });

  it('rejects bad keys and values that have no JSON form', async () => {
    const h = dashHarness();
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    const attempts = [
      h.dash.storage.get(''),
      h.dash.storage.get('k'.repeat(129)),
      h.dash.storage.set('k', undefined),
      h.dash.storage.set('k', () => 1),
      h.dash.storage.set('k', cyclic),
      h.dash.storage.set('k', 1n),
      h.dash.storage.set(7 as unknown as string, 1),
      h.dash.storage.remove(''),
    ];
    for (const p of attempts) expect((await rejection(p)).code).toBe('VALIDATION_FAILED');
    expect(h.rpcs()).toHaveLength(0);
    const failing = h.dash.storage.set('k', 1);
    await tick();
    h.fail('LIMIT_REACHED');
    expect((await rejection(failing)).code).toBe('LIMIT_REACHED');
  });
});

describe('props, resize, theme and visibility', () => {
  it('TC-RT-029 props update live and call onProps; unsubscribe stops calls', () => {
    const h = dashHarness();
    expect(h.dash.props).toEqual({ a: 1 });
    const seen: unknown[] = [];
    const off = h.dash.onProps((p) => seen.push(p));
    h.setProps({ a: 2 });
    expect(h.dash.props).toEqual({ a: 2 });
    expect(Object.isFrozen(h.dash.props)).toBe(true);
    off();
    h.setProps({ a: 3 });
    expect(seen).toEqual([{ a: 2 }]);
  });

  it('TC-RT-030 resize calls onResize with the new size', () => {
    const h = dashHarness();
    const seen: unknown[] = [];
    h.dash.onResize((s) => seen.push(s));
    h.setSize({ cols: 6, rows: 4, width: 480, height: 256 });
    expect(seen).toEqual([{ cols: 6, rows: 4, width: 480, height: 256 }]);
  });

  it('a throwing listener is reported and does not stop the others', () => {
    const h = dashHarness();
    const seen: unknown[] = [];
    h.dash.onProps(() => {
      throw new Error('listener');
    });
    h.dash.onProps((p) => seen.push(p));
    h.setProps({ b: 1 });
    expect(seen).toEqual([{ b: 1 }]);
    expect((h.reported[0] as Error).message).toBe('listener');
  });

  it('theme is replaced as a frozen copy; non-function callbacks are refused', () => {
    const h = dashHarness();
    h.setTheme({ '--dash-text': '#000' });
    expect(h.dash.theme).toEqual({ '--dash-text': '#000' });
    expect(Object.isFrozen(h.dash.theme)).toBe(true);
    expect(() => h.dash.onProps('x' as never)).toThrow(/callback/);
    expect(() => h.dash.refresh(15, 'x' as never)).toThrow(/function/);
  });

  it('visibility drives refresh; repeating the same visibility is a no-op', () => {
    const h = dashHarness({ visible: false });
    let runs = 0;
    h.dash.refresh(15, () => {
      runs++;
    });
    expect(runs).toBe(0);
    h.setVisible(false);
    h.setVisible(true);
    h.setVisible(true);
    expect(runs).toBe(1);
  });
});

describe('events', () => {
  it('on() subscribes once per event name and unsubscribes after the last listener', async () => {
    const h = dashHarness();
    const a: unknown[] = [];
    const offA = h.dash.on('tick', (p) => a.push(p));
    const offB = h.dash.on('tick', () => undefined);
    await tick();
    expect(h.rpcs().map((m) => [m.method, m.params])).toEqual([['subscribe', { event: 'tick' }]]);
    h.ok();
    h.deliver('tick', 1);
    h.deliver('other', 2);
    expect(a).toEqual([1]);
    offA();
    offB();
    offB();
    await tick();
    expect(h.last()).toMatchObject({ method: 'unsubscribe', params: { event: 'tick' } });
    h.fail('INTERNAL');
    await tick();
    expect(h.warned).toHaveLength(1);
  });

  it('emit sends JSON payloads and refuses bad names and payloads synchronously', async () => {
    const h = dashHarness();
    h.dash.emit('tick', { n: 1 });
    h.dash.emit('ping');
    await tick();
    expect(h.rpcs().map((m) => m.params)).toEqual([
      { event: 'tick', payload: { n: 1 } },
      { event: 'ping' },
    ]);
    expect(() => {
      h.dash.emit('x'.repeat(FRAME.eventNameMaxLength + 1));
    }).toThrow(/event name/);
    expect(() => h.dash.on('', () => undefined)).toThrow(/event name/);
    expect(() => {
      h.dash.emit('tick', 'x'.repeat(16 * 1024));
    }).toThrow(/16 KB/);
    expect(() => {
      h.dash.emit('tick', () => 1);
    }).toThrow(/JSON/);
    expect(h.rpcs()).toHaveLength(2);
  });
});

describe('dash.log', () => {
  it('sends JSON-safe args without waiting for a reply', () => {
    const h = dashHarness();
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    h.dash.log(
      'a',
      1,
      undefined,
      new TypeError('bad'),
      2n,
      Symbol('s'),
      { x: [1] },
      cyclic,
      () => 1,
    );
    expect(h.last()).toMatchObject({
      method: 'log',
      params: {
        level: 'log',
        args: [
          'a',
          1,
          'undefined',
          'TypeError: bad',
          '2',
          'Symbol(s)',
          { x: [1] },
          '[object Object]',
          '() => 1',
        ],
      },
    });
  });

  it('truncates logs over the cap into one string', () => {
    const h = dashHarness();
    h.dash.log('x'.repeat(FRAME.logMaxBytes));
    const args = (h.last().params as { args: unknown[] }).args;
    expect(args).toHaveLength(1);
    expect(String(args[0])).toMatch(/… \(truncated\)$/);
    expect(JSON.stringify(h.last()).length).toBeLessThan(FRAME.logMaxBytes);
  });
});

describe('dash.openLink (FR-06.5, SEC-24)', () => {
  it('TC-RT-034 asks the host and resolves with whether the user opened the link', async () => {
    const h = dashHarness();
    const opened = h.dash.openLink('https://news.ycombinator.com/item?id=1');
    await tick();
    expect(h.last()).toMatchObject({
      method: 'openLink',
      params: { url: 'https://news.ycombinator.com/item?id=1' },
    });
    h.ok({ opened: true });
    await expect(opened).resolves.toBe(true);
    const cancelled = h.dash.openLink('https://example.org/');
    await tick();
    h.ok({ opened: false });
    await expect(cancelled).resolves.toBe(false);
  });

  it('TC-RT-035 anything but an https link rejects VALIDATION_FAILED without asking', async () => {
    const h = dashHarness();
    for (const url of [
      'http://example.org/',
      'javascript:alert(1)',
      'https://user:pw@example.org/',
      '/relative',
      42,
      `https://example.org/${'a'.repeat(FRAME.linkMaxLength)}`,
    ]) {
      const e = await rejection(h.dash.openLink(url as string));
      expect(e.code, String(url)).toBe('VALIDATION_FAILED');
    }
    expect(h.rpcs()).toHaveLength(0);
  });
});

describe('dash.alert (FR-19)', () => {
  it('TC-AL-007 sends title, body and key, and resolves with what the host answered', async () => {
    const h = dashHarness();
    const done = h.dash.alert({ title: '  Revenue dropped ', body: 'Down 12%', key: 'rev' });
    await tick();
    expect(h.last()).toMatchObject({
      method: 'alert',
      params: { title: 'Revenue dropped', body: 'Down 12%', key: 'rev' },
    });
    h.ok({ sent: true });
    await expect(done).resolves.toEqual({ sent: true });
  });

  it('TC-AL-007 a malformed alert rejects VALIDATION_FAILED without asking', async () => {
    const h = dashHarness();
    for (const bad of [
      undefined,
      'just a string',
      { title: '' },
      { title: 42 },
      { title: 'x'.repeat(81) },
      { title: 'ok', body: 'x'.repeat(301) },
      { title: 'ok', key: '' },
      { title: 'ok', to: 'someone@example.com' },
    ]) {
      const e = await rejection(h.dash.alert(bad as never));
      expect(e.code, JSON.stringify(bad)).toBe('VALIDATION_FAILED');
    }
    expect(h.rpcs()).toHaveLength(0);
  });
});
