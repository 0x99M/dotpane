// FrameHost behaviour (TEST-PLAN §3.15: TC-RT-012, 014, 015, 018, 019) and the host → frame API.
import { FRAME } from '@dotpane/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { HostApiError } from './api.ts';
import type { FetchEntry } from './frame-host.ts';
import { flush, INSTANCE_ID, Page, StubApi } from './testing.ts';

let page: Page;
afterEach(async () => {
  await page.close();
});

async function readyFrame(overrides = {}, api = new StubApi()) {
  const mounted = page.mount(overrides, api);
  mounted.load();
  await mounted.frame.waitFor((m) => m.type === 'boot');
  await mounted.frame.ready();
  return mounted;
}

const rpc = (id: number, method: string, params: unknown) => ({ type: 'rpc', id, method, params });

describe('preview storage', () => {
  it('TC-RT-012 works in memory, is empty after a remount, and never calls the API', async () => {
    page = new Page();
    const api = new StubApi();
    const preview = { context: { type: 'preview' as const, paneId: 'p1' } };
    const first = await readyFrame(preview, api);
    first.frame.send(rpc(1, 'storage.set', { key: 'n', value: { count: 1 } }));
    first.frame.send(rpc(2, 'storage.get', { key: 'n' }));
    first.frame.send(rpc(3, 'storage.keys', {}));
    first.frame.send(rpc(4, 'storage.get', { key: 'missing' }));
    first.frame.send(rpc(5, 'storage.remove', { key: 'n' }));
    first.frame.send(rpc(6, 'storage.keys', {}));
    await first.frame.waitForResult(6);
    expect(first.frame.results().filter((r) => r.id > 0)).toEqual([
      { type: 'result', id: 1, ok: true },
      { type: 'result', id: 2, ok: true, result: { count: 1 } },
      { type: 'result', id: 3, ok: true, result: ['n'] },
      { type: 'result', id: 4, ok: true },
      { type: 'result', id: 5, ok: true },
      { type: 'result', id: 6, ok: true, result: [] },
    ]);
    first.frame.send(rpc(7, 'storage.set', { key: 'n', value: 2 }));
    await first.frame.waitForResult(7);
    first.host.destroy();

    const second = await readyFrame(preview, api);
    second.frame.send(rpc(1, 'storage.keys', {}));
    expect(await second.frame.waitForResult(1)).toEqual({
      type: 'result',
      id: 1,
      ok: true,
      result: [],
    });
    expect(api.calls).toEqual([]);
  });

  it('applies the storage limits in preview too (FR-09.2)', async () => {
    page = new Page();
    const { frame } = await readyFrame({
      context: { type: 'preview', paneId: 'p1' },
      limits: {
        minRefreshSeconds: 15,
        storageValueBytes: 10,
        storageKeysPerInstance: 2,
        storageBytesPerInstance: 12,
      },
    });
    frame.send(rpc(1, 'storage.set', { key: 'a', value: 'x'.repeat(9) })); // 11 bytes as JSON
    frame.send(rpc(2, 'storage.set', { key: 'a', value: 'xxxx' })); // 6
    frame.send(rpc(3, 'storage.set', { key: 'b', value: 'xxxx' })); // 6, total 12
    frame.send(rpc(4, 'storage.set', { key: 'c', value: 1 })); // third key
    frame.send(rpc(5, 'storage.set', { key: 'b', value: 'xxxxx' })); // total 13
    frame.send(rpc(6, 'storage.set', { key: 'b', value: 'xxx' })); // replacing b: total 11
    await frame.waitForResult(6);
    expect(
      frame
        .results()
        .filter((r) => r.id > 0)
        .map((r) => (r.ok ? 'ok' : r.error.code)),
    ).toEqual(['VALIDATION_FAILED', 'ok', 'ok', 'LIMIT_REACHED', 'LIMIT_REACHED', 'ok']);
  });
});

describe('instance storage', () => {
  it('calls the storage API with the host-assigned instance and maps API errors', async () => {
    page = new Page();
    const api = new StubApi();
    const { frame } = await readyFrame({}, api);
    frame.send(rpc(1, 'storage.set', { key: 'k', value: [1] }));
    frame.send(rpc(2, 'storage.get', { key: 'k' }));
    frame.send(rpc(3, 'storage.keys', {}));
    frame.send(rpc(4, 'storage.remove', { key: 'k' }));
    await frame.waitForResult(4);
    expect(api.calls).toEqual([
      { method: 'storage.set', args: [INSTANCE_ID, 'k', [1]] },
      { method: 'storage.get', args: [INSTANCE_ID, 'k'] },
      { method: 'storage.keys', args: [INSTANCE_ID] },
      { method: 'storage.remove', args: [INSTANCE_ID, 'k'] },
    ]);
    expect(frame.result(2)).toEqual({ type: 'result', id: 2, ok: true, result: [1] });
    expect(frame.result(3)).toEqual({ type: 'result', id: 3, ok: true, result: ['k'] });

    api.storage.get = () => Promise.reject(new HostApiError('RATE_LIMITED', 'slow down'));
    api.storage.keys = () => Promise.reject(new Error('network down'));
    frame.send(rpc(5, 'storage.get', { key: 'k' }));
    frame.send(rpc(6, 'storage.keys', {}));
    await frame.waitForResult(6);
    expect(frame.result(5)).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED', message: 'slow down' },
    });
    expect(frame.result(6)).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL', message: 'storage failed' },
    });
  });

  it('TC-STO-007 after a failed read, saving over that key is refused until a read succeeds (LR-88)', async () => {
    page = new Page();
    const api = new StubApi();
    api.values.set('log', [1, 2, 3]);
    const { frame, host } = await readyFrame({}, api);
    const shown: unknown[] = [];
    host.on('storage', (p) => shown.push(p));
    const realGet = api.storage.get;
    api.storage.get = () => Promise.reject(new HostApiError('SERVICE_BUSY', 'busy'));
    frame.send(rpc(1, 'storage.get', { key: 'log' }));
    await frame.waitForResult(1);
    // The pane took the failure for "nothing saved" and adds an entry: not saved over the data.
    frame.send(rpc(2, 'storage.set', { key: 'log', value: [9] }));
    frame.send(rpc(3, 'storage.remove', { key: 'log' }));
    await frame.waitForResult(3);
    for (const id of [2, 3])
      expect(frame.result(id)).toMatchObject({ ok: false, error: { code: 'STORAGE_NOT_LOADED' } });
    expect(api.values.get('log')).toEqual([1, 2, 3]);
    expect(api.calls.filter((c) => c.method !== 'storage.get')).toEqual([]);
    // Other keys are not held back.
    frame.send(rpc(4, 'storage.set', { key: 'other', value: 1 }));
    expect(await frame.waitForResult(4)).toMatchObject({ ok: true });
    expect(shown).toEqual([
      { problem: 'not_loaded', code: 'SERVICE_BUSY' },
      { problem: 'not_saved', code: 'STORAGE_NOT_LOADED' },
      { problem: 'not_saved', code: 'STORAGE_NOT_LOADED' },
    ]);
    // A read that succeeds lets saves through again.
    api.storage.get = realGet;
    frame.send(rpc(5, 'storage.get', { key: 'log' }));
    expect(await frame.waitForResult(5)).toMatchObject({ ok: true, result: [1, 2, 3] });
    frame.send(rpc(6, 'storage.set', { key: 'log', value: [1, 2, 3, 4] }));
    expect(await frame.waitForResult(6)).toMatchObject({ ok: true });
    expect(api.values.get('log')).toEqual([1, 2, 3, 4]);
  });

  it('TC-STO-007 after a failed keys(), only keys read since may be saved; a good keys() clears it', async () => {
    page = new Page();
    const api = new StubApi();
    const { frame } = await readyFrame({}, api);
    const realKeys = api.storage.keys;
    api.storage.keys = () => Promise.reject(new Error('network down'));
    frame.send(rpc(1, 'storage.keys', {}));
    await frame.waitForResult(1);
    frame.send(rpc(2, 'storage.set', { key: 'a', value: 1 }));
    expect(await frame.waitForResult(2)).toMatchObject({
      ok: false,
      error: { code: 'STORAGE_NOT_LOADED' },
    });
    frame.send(rpc(3, 'storage.get', { key: 'b' }));
    await frame.waitForResult(3);
    frame.send(rpc(4, 'storage.set', { key: 'b', value: 2 }));
    expect(await frame.waitForResult(4)).toMatchObject({ ok: true });
    api.storage.keys = realKeys;
    frame.send(rpc(5, 'storage.keys', {}));
    await frame.waitForResult(5);
    frame.send(rpc(6, 'storage.set', { key: 'a', value: 1 }));
    expect(await frame.waitForResult(6)).toMatchObject({ ok: true });
  });

  it('TC-STO-007 a failed save is reported to the page with its code (LR-88)', async () => {
    page = new Page();
    const api = new StubApi();
    const { frame, host } = await readyFrame({}, api);
    const shown: unknown[] = [];
    host.on('storage', (p) => shown.push(p));
    api.storage.set = () => Promise.reject(new HostApiError('LIMIT_REACHED', 'full'));
    frame.send(rpc(1, 'storage.set', { key: 'k', value: 1 }));
    expect(await frame.waitForResult(1)).toMatchObject({
      ok: false,
      error: { code: 'LIMIT_REACHED' },
    });
    expect(shown).toEqual([{ problem: 'not_saved', code: 'LIMIT_REACHED' }]);
  });
});

describe('fetch', () => {
  it('passes the request through, replies without durationMs, and fires a fetch event', async () => {
    page = new Page();
    let now = 100;
    const api = new StubApi();
    api.respond = () => {
      now += 42;
      return Promise.resolve({
        status: 201,
        statusText: 'Created',
        headers: [['x', 'y']],
        body: 'AQID',
        bodyEncoding: 'base64',
        fromCache: true,
        durationMs: 40,
      });
    };
    const { frame, host } = await readyFrame({ now: () => now }, api);
    const events: FetchEntry[] = [];
    host.on('fetch', (e) => events.push(e));
    frame.send(
      rpc(1, 'fetch', {
        url: 'https://x.example.org/{{secrets.T}}',
        method: 'POST',
        headers: [['a', 'b']],
        body: 'AQID',
        bodyEncoding: 'base64',
      }),
    );
    expect(await frame.waitForResult(1)).toEqual({
      type: 'result',
      id: 1,
      ok: true,
      result: {
        status: 201,
        statusText: 'Created',
        headers: [['x', 'y']],
        body: 'AQID',
        bodyEncoding: 'base64',
        fromCache: true,
      },
    });
    expect(api.calls[0]?.args[0]).toEqual({
      context: { type: 'instance', instanceId: INSTANCE_ID },
      request: {
        method: 'POST',
        url: 'https://x.example.org/{{secrets.T}}',
        headers: [['a', 'b']],
        body: 'AQID',
        bodyEncoding: 'base64',
        cache: 0,
      },
    });
    expect(events).toEqual([
      {
        method: 'POST',
        url: 'https://x.example.org/{{secrets.T}}',
        durationMs: 42,
        status: 201,
        fromCache: true,
      },
    ]);
  });

  it('uses the preview context in the editor', async () => {
    page = new Page();
    const api = new StubApi();
    const { frame } = await readyFrame({ context: { type: 'preview', paneId: 'p9' } }, api);
    frame.send(rpc(1, 'fetch', { url: 'https://x.example.org/' }));
    await frame.waitForResult(1);
    expect(api.calls[0]?.args[0]).toMatchObject({ context: { type: 'preview', paneId: 'p9' } });
  });

  it('maps API errors to the frame; unknown codes and other failures become INTERNAL', async () => {
    page = new Page();
    const api = new StubApi();
    const { frame, host } = await readyFrame({}, api);
    const events: FetchEntry[] = [];
    host.on('fetch', (e) => events.push(e));
    const failures = [
      new HostApiError('PROXY_HOST_NOT_ALLOWED', 'x'.repeat(600)),
      new HostApiError('NOT_A_CODE' as 'INTERNAL', 'odd'),
      new TypeError('Failed to fetch'),
    ];
    for (const [i, failure] of failures.entries()) {
      api.respond = () => Promise.reject(failure);
      frame.send(rpc(i + 1, 'fetch', { url: 'https://x.example.org/' }));
      await frame.waitForResult(i + 1);
    }
    expect(frame.result(1)).toMatchObject({
      ok: false,
      error: { code: 'PROXY_HOST_NOT_ALLOWED', message: 'x'.repeat(500) },
    });
    expect(frame.result(2)).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(frame.result(3)).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL', message: 'the request failed' },
    });
    expect(events.map((e) => e.code)).toEqual(['PROXY_HOST_NOT_ALLOWED', 'INTERNAL', 'INTERNAL']);
  });

  it('TC-RT-015 a 2 MB binary response (2.7 MB base64) is delivered; over 3 MB becomes an error', async () => {
    page = new Page();
    const api = new StubApi();
    const { frame } = await readyFrame({}, api);
    const body = Buffer.alloc(2 * 1024 * 1024, 7).toString('base64');
    api.respond = () =>
      Promise.resolve({
        status: 200,
        statusText: 'OK',
        headers: [],
        body,
        bodyEncoding: 'base64',
        fromCache: false,
        durationMs: 1,
      });
    frame.send(rpc(1, 'fetch', { url: 'https://x.example.org/binary' }));
    const delivered = await frame.waitForResult(1);
    expect(delivered.ok && (delivered.result as { body: string }).body.length).toBe(body.length);

    const tooBig = 'x'.repeat(FRAME.hostToFrameMaxBytes + 1);
    api.respond = () =>
      Promise.resolve({
        status: 200,
        statusText: 'OK',
        headers: [],
        body: tooBig,
        bodyEncoding: 'text',
        fromCache: false,
        durationMs: 1,
      });
    frame.send(rpc(2, 'fetch', { url: 'https://x.example.org/big' }));
    expect(await frame.waitForResult(2)).toEqual({
      type: 'result',
      id: 2,
      ok: false,
      error: { code: 'PROXY_RESPONSE_TOO_LARGE', message: 'the response is too large' },
    });
  });

  it('a reply that arrives after destroy goes nowhere', async () => {
    page = new Page();
    const api = new StubApi();
    let finish: () => void = () => undefined;
    api.respond = () =>
      new Promise((_resolve, reject) => {
        finish = () => {
          reject(new HostApiError('PROXY_TIMEOUT', 'late'));
        };
      });
    const { frame, host } = await readyFrame({}, api);
    const events: unknown[] = [];
    host.on('fetch', (e) => events.push(e));
    frame.send(rpc(1, 'fetch', { url: 'https://x.example.org/' }));
    await flush();
    host.destroy();
    host.destroy();
    finish();
    await flush();
    expect(frame.result(1)).toBeUndefined();
    expect(events).toEqual([]);
    expect(host.state).toBe('destroyed');
  });
});

describe('logs', () => {
  it('TC-RT-014 canvas: dropped, or debug-level with dp:debug=1; editor: the log event', async () => {
    page = new Page();
    const canvas = await readyFrame({ console: 'canvas' });
    canvas.frame.send(rpc(1, 'log', { level: 'log', args: ['quiet'] }));
    await flush();
    expect(page.debugs).toEqual([]);
    page.win.localStorage.setItem('dp:debug', '1');
    canvas.frame.send(rpc(2, 'log', { level: 'warn', args: ['loud', 1] }));
    await flush();
    expect(page.debugs).toEqual([['[pane Test pane]', 'loud', 1]]);

    const editor = await readyFrame({ console: 'editor' });
    const entries: unknown[] = [];
    editor.host.on('log', (e) => entries.push(e));
    editor.frame.send(rpc(3, 'log', { level: 'error', args: [{ a: 1 }] }));
    await flush();
    expect(entries).toEqual([{ level: 'error', args: [{ a: 1 }] }]);
    expect(editor.frame.result(3)).toBeUndefined(); // logs are not answered
  });

  it('TC-RT-014 a page without readable localStorage drops canvas logs', async () => {
    page = new Page();
    const { frame } = await readyFrame({ console: 'canvas' });
    Object.defineProperty(page.win, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('denied');
      },
    });
    frame.send(rpc(1, 'log', { level: 'log', args: ['x'] }));
    await flush();
    expect(page.debugs).toEqual([]);
  });
});

describe('visibility', () => {
  it('TC-RT-018 IntersectionObserver and document.hidden send visibility only on change', async () => {
    page = new Page();
    const { frame, host } = await readyFrame();
    const visibility = () =>
      frame.received.flatMap((m) => (m.type === 'visibility' ? [m.visible] : []));
    const observe = page.observers[0];
    expect(observe).toBeDefined();
    observe?.([{ isIntersecting: false }]);
    observe?.([{ isIntersecting: false }]);
    observe?.([]);
    await flush();
    expect(visibility()).toEqual([false]);
    observe?.([{ isIntersecting: true }]);
    await flush();
    expect(visibility()).toEqual([false, true]);
    page.setHidden(true);
    page.setHidden(true);
    await flush();
    expect(visibility()).toEqual([false, true, false]);
    page.setHidden(false);
    host.setVisibility(false);
    host.setVisibility(false);
    await flush();
    expect(visibility()).toEqual([false, true, false, true, false]);
    host.setVisibility(true);
    await flush();
    expect(visibility()).toEqual([false, true, false, true, false, true]);
  });

  it('boots hidden when the tab is hidden or the page says so before load', async () => {
    page = new Page();
    page.setHidden(true);
    const mounted = page.mount();
    mounted.load();
    expect(await mounted.frame.waitFor((m) => m.type === 'boot')).toMatchObject({ visible: false });
    page.setHidden(false);
    const other = page.mount();
    other.host.setVisibility(false);
    other.load();
    expect(await other.frame.waitFor((m) => m.type === 'boot')).toMatchObject({ visible: false });
  });

  it('works without IntersectionObserver', async () => {
    page = new Page();
    Object.defineProperty(page.win, 'IntersectionObserver', {
      configurable: true,
      value: undefined,
    });
    const { frame } = await readyFrame();
    page.setHidden(true);
    await frame.waitFor((m) => m.type === 'visibility');
    expect(frame.received.filter((m) => m.type === 'visibility')).toEqual([
      { type: 'visibility', visible: false },
    ]);
  });
});

describe('host → frame', () => {
  it('TC-RT-019 an error message calls the error hook of that frame only', async () => {
    page = new Page();
    const a = await readyFrame();
    const b = await readyFrame();
    const errorsA: unknown[] = [];
    const errorsB: unknown[] = [];
    const off = a.host.on('error', (e) => errorsA.push(e));
    b.host.on('error', (e) => errorsB.push(e));
    a.frame.send({ type: 'error', message: 'boom', stack: 'at pane' });
    await flush();
    expect(errorsA).toEqual([{ message: 'boom', stack: 'at pane' }]);
    expect(errorsB).toEqual([]);
    off();
    a.frame.send({ type: 'error', message: 'again' });
    await flush();
    expect(errorsA).toHaveLength(1);
  });

  it('setProps, resize and setTheme update the boot state before load and post after it', async () => {
    page = new Page();
    const { host, frame, load } = page.mount();
    host.setProps({ a: 2 });
    host.resize({ cols: 6, rows: 4, width: 480, height: 256 });
    host.setTheme({ '--dash-text': '#000' });
    host.emit('tick', 1); // not ready: dropped
    load();
    expect(await frame.waitFor((m) => m.type === 'boot')).toMatchObject({
      props: { a: 2 },
      size: { cols: 6, rows: 4, width: 480, height: 256 },
      theme: { '--dash-text': '#000' },
    });
    await frame.ready();
    host.setProps({ a: 3 });
    host.resize({ cols: 2, rows: 2, width: 100, height: 100 });
    host.setTheme({});
    host.emit('tick', 1);
    host.emit('ping');
    await flush();
    expect(frame.received.filter((m) => m.type !== 'boot' && m.type !== 'result')).toEqual([
      { type: 'props', props: { a: 3 } },
      { type: 'resize', size: { cols: 2, rows: 2, width: 100, height: 100 } },
      { type: 'theme', theme: {} },
      { type: 'event', event: 'tick', payload: 1 },
      { type: 'event', event: 'ping' },
    ]);
  });

  it('an oversized non-reply message is dropped with a warning', async () => {
    page = new Page();
    const { host, frame } = await readyFrame();
    host.setProps({ big: 'x'.repeat(FRAME.hostToFrameMaxBytes) });
    await flush();
    expect(frame.received.some((m) => m.type === 'props')).toBe(false);
    expect(page.warnings.some((w) => w.includes('oversized'))).toBe(true);
  });

  it('methods before mount are no-ops; ready is reported once', async () => {
    page = new Page();
    const { FrameHost } = await import('./frame-host.ts');
    const idle = new FrameHost();
    idle.setProps({});
    idle.resize({ cols: 1, rows: 1, width: 0, height: 0 });
    idle.setTheme({});
    idle.destroy();
    expect(idle.state).toBe('destroyed');
    expect(idle.iframe).toBeUndefined();

    const mounted = page.mount();
    const readies: unknown[] = [];
    mounted.host.on('ready', () => readies.push(1));
    mounted.load();
    await mounted.frame.waitFor((m) => m.type === 'boot');
    await mounted.frame.ready();
    await mounted.frame.ready();
    expect(readies).toEqual([1]);
    expect(mounted.host.state).toBe('ready');
  });

  it('a load with no contentWindow does nothing', async () => {
    page = new Page();
    const mounted = page.mount();
    Object.defineProperty(mounted.iframe, 'contentWindow', { configurable: true, value: null });
    mounted.load();
    await flush();
    expect(mounted.host.state).toBe('loading');
  });
});
