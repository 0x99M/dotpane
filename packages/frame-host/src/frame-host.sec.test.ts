// FrameHost security cases (SEC-06, SEC-09, SEC-19; TEST-PLAN §3.15).
import {
  ALERTS,
  type AlertParams,
  type AlertResult,
  FRAME,
  FrameToHostSchema,
} from '@dotpane/shared';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import { CanvasBus } from './bus.ts';
import { runtimeFrameUrl, SANDBOX } from './frame-host.ts';
import { HostApiError } from './api.ts';
import { flush, INSTANCE_ID, Page, RUNTIME_URL, StubApi } from './testing.ts';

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

describe('iframe', () => {
  it('TC-RT-017 has exactly the attributes in TDD §6.1', () => {
    page = new Page();
    const { iframe } = page.mount();
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(SANDBOX).toBe('allow-scripts');
    expect(iframe.sandbox.length).toBe(1);
    expect(iframe.getAttribute('allow')).toBe('');
    expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(iframe.getAttribute('loading')).toBe('lazy');
    expect(iframe.getAttribute('title')).toBe('Test pane');
    expect(iframe.getAttribute('src')).toBe(RUNTIME_URL);
    expect(runtimeFrameUrl('https://uc.test', '0123456789abcdef')).toBe(RUNTIME_URL);
    expect(runtimeFrameUrl('https://uc.test/ignored/path', 'b')).toBe(
      'https://uc.test/runtime/v1/b/frame.html',
    );
    expect(iframe.getAttributeNames().sort()).toEqual(
      ['allow', 'loading', 'referrerpolicy', 'sandbox', 'src', 'title'].sort(),
    );
  });

  it('refuses a non-http runtime URL and a second mount', () => {
    page = new Page();
    expect(() => page.mount({ runtimeUrl: 'javascript:alert(1)' })).toThrow(/http/);
    const { host, container, options } = page.mount();
    expect(() => host.mount(container, options)).toThrow(/once/);
  });

  it('TC-RT-016 posts dp:init once; a second load destroys the frame as "navigated away"', async () => {
    page = new Page();
    const { host, iframe, inits, load, frame } = page.mount();
    const stopped: unknown[] = [];
    host.on('stopped', (e) => stopped.push(e));
    load();
    expect(inits).toEqual([{ message: { type: 'dp:init', protocol: 1 }, origin: '*' }]);
    await frame.waitFor((m) => m.type === 'boot');
    load();
    expect(inits).toHaveLength(1);
    expect(stopped).toEqual([{ reason: 'navigated' }]);
    expect(host.state).toBe('stopped');
    expect(iframe.isConnected).toBe(false);
    load();
    expect(inits).toHaveLength(1);
    // Messages on the old port go nowhere.
    frame.send({ type: 'ready' });
    await flush();
    expect(host.state).toBe('stopped');
  });

  it('the boot message carries the code, props, theme, size, visibility and limits only', async () => {
    page = new Page();
    const { frame, load } = page.mount();
    load();
    expect(await frame.waitFor((m) => m.type === 'boot')).toEqual({
      type: 'boot',
      html: '<p>hi</p>',
      css: 'p{}',
      js: 'dash.log(1)',
      props: { a: 1 },
      theme: { '--dash-bg': '#fff' },
      size: { cols: 4, rows: 3, width: 300, height: 200 },
      visible: true,
      limits: { minRefreshSeconds: 15 },
    });
  });

  it('the boot message has the three files only, also when the code it was given carries more', async () => {
    page = new Page();
    // What a caller holds may be a whole version; the frame refuses a key it does not know.
    const version = { html: '<p>v</p>', css: '', js: '', name: 'A version', number: 2 };
    const { frame, load } = page.mount({ code: version });
    load();
    const boot = await frame.waitFor((m) => m.type === 'boot');
    expect(Object.keys(boot).sort()).toEqual(
      ['css', 'html', 'js', 'limits', 'props', 'size', 'theme', 'type', 'visible'].sort(),
    );
    expect(boot).toMatchObject({ html: '<p>v</p>', css: '', js: '' });
  });
});

describe('frame messages', () => {
  it('TC-RT-004 an unknown method is rejected, logged, and never reaches the API', async () => {
    page = new Page();
    const { frame, api, host } = await readyFrame();
    const rejected: unknown[] = [];
    host.on('rejected', (e) => rejected.push(e));
    frame.send({ type: 'rpc', id: 1, method: 'eval', params: {} });
    const reply = await frame.waitForResult(1);
    expect(reply).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(rejected).toEqual([{ reason: 'invalid' }]);
    expect(page.warnings.some((w) => w.includes('invalid'))).toBe(true);
    expect(api.calls).toEqual([]);
  });

  it('TC-RT-005 a message over 300 KB is dropped with one error back', async () => {
    page = new Page();
    const { frame, api } = await readyFrame();
    const over = FRAME.frameToHostMaxBytes + 1;
    const message = { type: 'rpc', id: 2, method: 'storage.set', params: { key: 'k', value: '' } };
    const padding = over - JSON.stringify(message).length;
    message.params.value = 'x'.repeat(padding);
    expect(new TextEncoder().encode(JSON.stringify(message)).length).toBe(over);
    frame.send(message);
    const fetch = {
      type: 'rpc',
      id: 3,
      method: 'fetch',
      params: { url: 'https://x.example.org/', body: 'x'.repeat(over) },
    };
    frame.send(fetch);
    await frame.waitForResult(3);
    expect(frame.results().filter((r) => r.id === 2 || r.id === 3)).toEqual([
      {
        type: 'result',
        id: 2,
        ok: false,
        error: { code: 'VALIDATION_FAILED', message: 'invalid message' },
      },
      {
        type: 'result',
        id: 3,
        ok: false,
        error: { code: 'PROXY_REQUEST_TOO_LARGE', message: 'invalid message' },
      },
    ]);
    expect(api.calls).toEqual([]);
  });

  it('TC-RT-006 fuzz: only schema-valid messages reach the API, and nothing throws', async () => {
    page = new Page();
    let now = 0;
    const api = new StubApi();
    const { frame } = await readyFrame({ now: () => now }, api);
    const key = fc.oneof(fc.string({ maxLength: 130 }), fc.anything());
    const paramsFor: Record<string, fc.Arbitrary<unknown>> = {
      fetch: fc.record(
        {
          url: fc.oneof(fc.webUrl(), fc.anything()),
          method: fc.constantFrom('GET', 'POST', 'TRACE', 'get'),
          headers: fc.oneof(fc.constant([]), fc.anything()),
          cache: fc.integer({ min: -1, max: 4000 }),
          context: fc.constant({ type: 'preview', paneId: 'p' }),
        },
        { requiredKeys: ['url'] },
      ),
      'storage.get': fc.record({ key }),
      'storage.set': fc.record({ key, value: fc.oneof(fc.jsonValue(), fc.anything()) }),
      'storage.remove': fc.record({ key, instanceId: fc.string() }, { requiredKeys: ['key'] }),
      'storage.keys': fc.oneof(fc.constant({}), fc.object()),
      emit: fc.record({ event: fc.string({ maxLength: 70 }), payload: fc.jsonValue() }),
      subscribe: fc.record({ event: fc.string({ maxLength: 70 }) }),
      log: fc.record({ level: fc.constantFrom('log', 'debug'), args: fc.array(fc.jsonValue()) }),
      eval: fc.object(),
    };
    // 5,000 random params per method (TEST-PLAN TC-RT-006), in a valid envelope, plus 5,000
    // arbitrary values as whole messages.
    const samples: unknown[] = Object.entries(paramsFor).flatMap(([method, params], m) =>
      fc
        .sample(fc.oneof(params, fc.anything()), { numRuns: 5000, seed: 12_345 + m })
        .map((value, i) => ({ type: 'rpc', id: i, method, params: value })),
    );
    samples.push(...fc.sample(fc.anything(), { numRuns: 5000, seed: 1 }));
    for (const [i, sample] of samples.entries()) {
      // A new minute every 99 messages: under the flood limit and under the refusals that stop a
      // frame (LR-56, TC-RT-056), so every sample is validated.
      if (i % 99 === 0) now += 61_000;
      frame.send(sample);
      if (i % 99 === 98) await flush();
    }
    await flush();
    interface Expected {
      method: string;
      args?: unknown[];
      url?: string;
    }
    const expected = samples.flatMap((sample): Expected[] => {
      const parsed = FrameToHostSchema.safeParse(sample);
      if (!parsed.success || parsed.data.type !== 'rpc') return [];
      const m = parsed.data;
      if (m.method === 'storage.get')
        return [{ method: m.method, args: [INSTANCE_ID, m.params.key] }];
      if (m.method === 'storage.set')
        return [{ method: m.method, args: [INSTANCE_ID, m.params.key, m.params.value] }];
      if (m.method === 'storage.remove')
        return [{ method: m.method, args: [INSTANCE_ID, m.params.key] }];
      if (m.method === 'storage.keys') return [{ method: m.method, args: [INSTANCE_ID] }];
      if (m.method === 'fetch') return [{ method: 'proxy', url: m.params.url }];
      return [];
    });
    const storageCalls = api.calls.filter((c) => c.method !== 'proxy');
    expect(storageCalls).toEqual(expected.filter((c) => c.method !== 'proxy'));
    // Fetches are also subject to the per-minute budget: a prefix of the valid ones gets through.
    const proxied = api.calls
      .filter((c) => c.method === 'proxy')
      .map((c) => (c.args[0] as { request: { url: string } }).request.url);
    const validFetches = expected
      .filter((c) => c.method === 'proxy')
      .map((c) => (c as { url: string }).url);
    expect(proxied).toEqual(validFetches.slice(0, proxied.length));
    expect(proxied.length).toBe(Math.min(validFetches.length, FRAME.fetchPerMinute));
    expect(expected.length).toBeGreaterThan(2000); // the generator does reach the API
  }, 120_000);

  it('TC-RT-007 RPCs before ready are rejected', async () => {
    page = new Page();
    const { frame, api, load } = page.mount();
    load();
    await frame.waitFor((m) => m.type === 'boot');
    frame.send({ type: 'rpc', id: 1, method: 'fetch', params: { url: 'https://x.example.org/' } });
    expect(await frame.waitForResult(1)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', message: 'the pane is not ready' },
    });
    expect(api.calls).toEqual([]);
  });

  it('messages before the first load go nowhere; errors before ready are still reported', async () => {
    page = new Page();
    const { host, frame, load } = page.mount();
    const errors: unknown[] = [];
    host.on('error', (e) => errors.push(e));
    load();
    await frame.waitFor((m) => m.type === 'boot');
    frame.send({ type: 'error', message: 'top-level throw', stack: 'at x' });
    frame.send({ type: 'error', message: 'no stack' });
    await flush();
    expect(errors).toEqual([
      { message: 'top-level throw', stack: 'at x' },
      { message: 'no stack' },
    ]);
  });

  it('TC-RT-008 a message on X claiming to be Y is handled as X; Y is unaffected', async () => {
    page = new Page();
    const apiX = new StubApi();
    const apiY = new StubApi();
    const x = await readyFrame({ context: { type: 'instance', instanceId: INSTANCE_ID } }, apiX);
    const yId = '0192f0a0-0000-7000-8000-0000000000ff';
    const y = await readyFrame({ context: { type: 'instance', instanceId: yId } }, apiY);
    x.frame.send({
      type: 'rpc',
      id: 1,
      method: 'storage.get',
      params: { key: 'k' },
      instanceId: yId,
    });
    x.frame.send({
      type: 'rpc',
      id: 2,
      method: 'storage.get',
      params: { key: 'k', instanceId: yId },
    });
    x.frame.send({ type: 'rpc', id: 3, method: 'storage.get', params: { key: 'k' }, source: 'Y' });
    x.frame.send({ type: 'rpc', id: 4, method: 'storage.get', params: { key: 'k' } });
    await x.frame.waitForResult(4);
    for (const id of [1, 2, 3])
      expect(x.frame.result(id)).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(apiX.calls).toEqual([{ method: 'storage.get', args: [INSTANCE_ID, 'k'] }]);
    expect(apiY.calls).toEqual([]);
    expect(y.frame.results().filter((r) => r.id !== 0)).toEqual([]);
  });

  it('TC-RT-009 fetch: the 11th concurrent call and the 61st within 60 s are RATE_LIMITED, per frame', async () => {
    page = new Page();
    let now = 0;
    const api = new StubApi();
    const pending: (() => void)[] = [];
    api.respond = () =>
      new Promise((resolve) => {
        pending.push(() => {
          resolve({
            status: 200,
            statusText: 'OK',
            headers: [],
            body: '',
            bodyEncoding: 'text',
            fromCache: false,
            durationMs: 1,
          });
        });
      });
    const a = await readyFrame({ now: () => now }, api);
    const b = await readyFrame({ now: () => now }, new StubApi());
    const fetch = (id: number) => ({
      type: 'rpc',
      id,
      method: 'fetch',
      params: { url: 'https://x.example.org/' },
    });
    for (let id = 1; id <= 11; id++) a.frame.send(fetch(id));
    await a.frame.waitForResult(11);
    expect(a.frame.result(11)).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    expect(api.calls).toHaveLength(10);
    // Another frame has its own counters.
    b.frame.send(fetch(1));
    expect(await b.frame.waitForResult(1)).toMatchObject({ ok: true });
    // Finish the 10 in flight; 50 more fit in the minute, the 61st doesn't.
    for (const done of pending.splice(0)) done();
    await flush();
    now = 30_000;
    for (let id = 12; id <= 61; id++) {
      a.frame.send(fetch(id));
      await a.frame.waitFor((m) => (m.type === 'result' && m.id === id) || pending.length > 0);
      for (const done of pending.splice(0)) done();
    }
    await a.frame.waitForResult(61);
    expect(a.frame.result(61)).toMatchObject({ ok: true });
    a.frame.send(fetch(62));
    expect(await a.frame.waitForResult(62)).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED' },
    });
    expect(api.calls).toHaveLength(60);
    // The window slides: a minute after the first ten, ten more fit.
    now = 60_000;
    a.frame.send(fetch(63));
    await a.frame.waitFor((m) => (m.type === 'result' && m.id === 63) || pending.length > 0);
    for (const done of pending.splice(0)) done();
    expect(await a.frame.waitForResult(63)).toMatchObject({ ok: true });
  }, 30_000);

  it('TC-STO-008 storage: past 10 in flight, calls wait their turn up to FRAME.storageQueued; the next is RATE_LIMITED, per frame (OQ-74, LR-88)', async () => {
    page = new Page();
    const api = new StubApi();
    const pending: (() => void)[] = [];
    let active = 0;
    let most = 0;
    api.storage.keys = (instanceId: string) => {
      api.calls.push({ method: 'storage.keys', args: [instanceId] });
      active++;
      most = Math.max(most, active);
      return new Promise((resolve) => {
        pending.push(() => {
          active--;
          resolve([]);
        });
      });
    };
    // A clock of our own: the 211 calls go in two batches a second apart, under the frame's
    // 200 messages a second (TC-RT-010).
    let now = 1_000_000;
    const a = await readyFrame({ now: () => now }, api);
    const b = await readyFrame({}, new StubApi());
    const keys = (id: number) => ({ type: 'rpc', id, method: 'storage.keys', params: {} });
    const accepted = FRAME.storageInflight + FRAME.storageQueued;
    now += 1000;
    for (let id = 1; id <= 150; id++) a.frame.send(keys(id));
    while (api.calls.length < FRAME.storageInflight) await flush();
    now += 1000;
    for (let id = 151; id <= accepted + 1; id++) a.frame.send(keys(id));
    // The one past the queue is refused without reaching the api; the rest wait.
    expect(await a.frame.waitForResult(accepted + 1)).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED' },
    });
    expect(api.calls).toHaveLength(FRAME.storageInflight);
    // Another frame has its own slots.
    b.frame.send(keys(1));
    expect(await b.frame.waitForResult(1)).toMatchObject({ ok: true });
    // Every waiting call is answered in turn, never more than ten at the api at once.
    while (api.calls.length < accepted || pending.length > 0) {
      for (const done of pending.splice(0)) done();
      await flush();
    }
    expect(await a.frame.waitForResult(accepted)).toMatchObject({ ok: true });
    expect(api.calls).toHaveLength(accepted);
    expect(most).toBe(FRAME.storageInflight);
  });

  it('TC-RT-056 a frame whose messages keep being refused is stopped (LR-56)', async () => {
    page = new Page();
    let now = 1_000_000;
    const api = new StubApi();
    const { frame, host } = await readyFrame({ now: () => now }, api);
    const stopped: unknown[] = [];
    host.on('stopped', (e) => stopped.push(e));
    // Refusals spread over the minute, under the flood limit: 100 are answered, the 101st stops it.
    for (let id = 1; id <= FRAME.refusalsPerMinute; id++) {
      if (id % 50 === 0) now += 1000;
      frame.send({ type: 'rpc', id, method: 'eval', params: {} });
    }
    await frame.waitForResult(FRAME.refusalsPerMinute);
    expect(host.state).toBe('ready');
    frame.send({ type: 'rpc', id: 999, method: 'eval', params: {} });
    await flush();
    expect(stopped).toEqual([{ reason: 'refused' }]);
    expect(host.state).toBe('stopped');
    expect(host.iframe?.isConnected ?? false).toBe(false);
    // A minute later another frame of the same pane would start afresh; this one stays stopped.
    now += 61_000;
    frame.send({ type: 'rpc', id: 1000, method: 'storage.keys', params: {} });
    await flush();
    expect(api.calls).toEqual([]);
  });

  it('TC-RT-010 floods: over 200 messages/s and 50 logs/s are dropped, with one error per window', async () => {
    page = new Page();
    let now = 1_000_000;
    const { frame, host } = await readyFrame({ now: () => now });
    const logs: unknown[] = [];
    host.on('log', (e) => logs.push(e));
    const rejected: unknown[] = [];
    host.on('rejected', (e) => rejected.push(e));
    now += 1000; // fresh window
    for (let id = 1; id <= 1000; id++)
      frame.send({ type: 'rpc', id, method: 'unsubscribe', params: { event: 'e' } });
    await frame.waitForResult(201);
    await flush();
    const replies = frame.results().filter((r) => r.id >= 1);
    expect(replies.filter((r) => r.ok)).toHaveLength(FRAME.messagesPerSecond);
    expect(replies.filter((r) => !r.ok)).toEqual([
      {
        type: 'result',
        id: 201,
        ok: false,
        error: { code: 'RATE_LIMITED', message: 'too many messages' },
      },
    ]);
    expect(rejected).toEqual([{ reason: 'flood' }]);

    now += 1000;
    for (let i = 0; i < 200; i++)
      frame.send({ type: 'rpc', id: 5000 + i, method: 'log', params: { level: 'log', args: [i] } });
    await flush();
    expect(logs).toHaveLength(FRAME.logsPerSecond);
    expect(rejected).toEqual([{ reason: 'flood' }, { reason: 'log_flood' }]);
    // Logs and messages recover in the next window.
    now += 1000;
    frame.send({
      type: 'rpc',
      id: 9000,
      method: 'log',
      params: { level: 'warn', args: ['again'] },
    });
    await flush();
    expect(logs).toHaveLength(FRAME.logsPerSecond + 1);
  });

  it('TC-RT-011 the frame cannot choose the proxy context', async () => {
    page = new Page();
    const api = new StubApi();
    const { frame } = await readyFrame({}, api);
    const url = 'https://x.example.org/';
    frame.send({
      type: 'rpc',
      id: 1,
      method: 'fetch',
      params: { url, context: { type: 'preview', paneId: 'p' } },
    });
    frame.send({ type: 'rpc', id: 2, method: 'fetch', params: { url, instanceId: 'other' } });
    frame.send({ type: 'rpc', id: 3, method: 'fetch', params: { url, paneId: 'p' } });
    frame.send({ type: 'rpc', id: 4, method: 'fetch', params: { url } });
    await frame.waitForResult(4);
    for (const id of [1, 2, 3])
      expect(frame.result(id)).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toEqual([
      {
        method: 'proxy',
        args: [
          {
            context: { type: 'instance', instanceId: INSTANCE_ID },
            request: {
              method: 'GET',
              url,
              headers: [],
              body: null,
              bodyEncoding: 'text',
              cache: 0,
            },
          },
        ],
      },
    ]);
  });

  it('TC-RT-013 the event bus: only subscribers on the same canvas receive, never the sender', async () => {
    page = new Page();
    const c1 = new CanvasBus();
    const c2 = new CanvasBus();
    const x = await readyFrame({ bus: c1 });
    const y = await readyFrame({ bus: c1 });
    const z = await readyFrame({ bus: c1 });
    const w = await readyFrame({ bus: c2 });
    for (const f of [x, y, w]) {
      f.frame.send({ type: 'rpc', id: 1, method: 'subscribe', params: { event: 'tick' } });
      await f.frame.waitForResult(1);
    }
    x.frame.send({
      type: 'rpc',
      id: 2,
      method: 'emit',
      params: { event: 'tick', payload: { n: 1 } },
    });
    await x.frame.waitForResult(2);
    await flush();
    const events = (f: typeof x) => f.frame.received.filter((m) => m.type === 'event');
    expect(events(y)).toEqual([{ type: 'event', event: 'tick', payload: { n: 1 } }]);
    expect(events(x)).toEqual([]);
    expect(events(z)).toEqual([]);
    expect(events(w)).toEqual([]);

    x.frame.send({ type: 'rpc', id: 3, method: 'emit', params: { event: 'e'.repeat(65) } });
    const payload = 'x'.repeat(FRAME.emitPayloadMaxBytes); // + 2 quotes > 16 KB
    x.frame.send({ type: 'rpc', id: 4, method: 'emit', params: { event: 'tick', payload } });
    await x.frame.waitForResult(4);
    expect(x.frame.result(3)).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(x.frame.result(4)).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    await flush();
    expect(events(y)).toHaveLength(1);

    // Unsubscribed and destroyed frames receive nothing more.
    y.frame.send({ type: 'rpc', id: 5, method: 'unsubscribe', params: { event: 'tick' } });
    await y.frame.waitForResult(5);
    w.host.destroy();
    x.frame.send({ type: 'rpc', id: 6, method: 'emit', params: { event: 'tick' } });
    await x.frame.waitForResult(6);
    await flush();
    expect(events(y)).toHaveLength(1);
  });

  it('caps subscriptions per frame', async () => {
    page = new Page();
    const { frame } = await readyFrame({ bus: new CanvasBus() });
    for (let i = 0; i <= FRAME.maxSubscriptions; i++)
      frame.send({
        type: 'rpc',
        id: 100 + i,
        method: 'subscribe',
        params: { event: `e${String(i)}` },
      });
    frame.send({ type: 'rpc', id: 999, method: 'subscribe', params: { event: 'e0' } });
    await frame.waitForResult(999);
    expect(frame.result(100 + FRAME.maxSubscriptions)).toMatchObject({
      ok: false,
      error: { code: 'LIMIT_REACHED' },
    });
    expect(frame.result(999)).toMatchObject({ ok: true }); // re-subscribing is free
  });

  it('values that structured clone allows but JSON does not are rejected', async () => {
    page = new Page();
    const { frame } = await readyFrame();
    const cyclic: Record<string, unknown> = { type: 'rpc', id: 1, method: 'log' };
    cyclic['params'] = cyclic;
    frame.send(cyclic);
    frame.send({ type: 'rpc', id: 2, method: 'log', params: { level: 'log', args: [1n] } });
    frame.send(new Map([['type', 'ready']]));
    frame.send({ type: 'rpc', id: 3, method: 'unsubscribe', params: { event: 'e' } });
    await frame.waitForResult(3);
    expect(frame.result(1)).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(frame.result(2)).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
  });
});

describe('dash.openLink (FR-06.5, SEC-24)', () => {
  const open = (id: number, url: string) => ({
    type: 'rpc',
    id,
    method: 'openLink',
    params: { url },
  });

  it('TC-RT-034 the host asks through its link listener and answers with the user’s choice', async () => {
    page = new Page();
    const { host, frame, iframe } = await readyFrame({ userActivation: () => true });
    const asked: { url: string; host: string; decide: (opened: boolean) => void }[] = [];
    host.on('link', (request) => asked.push(request));
    frame.send(open(1, 'https://news.ycombinator.com/item?id=1'));
    await flush();
    expect(asked.map((a) => [a.url, a.host])).toEqual([
      ['https://news.ycombinator.com/item?id=1', 'news.ycombinator.com'],
    ]);
    expect(frame.result(1)).toBeUndefined(); // waiting for the user
    asked[0]?.decide(true);
    asked[0]?.decide(false); // only the first answer counts
    expect((await frame.waitForResult(1)).ok).toBe(true);
    expect(frame.result(1)).toMatchObject({ ok: true, result: { opened: true } });

    frame.send(open(2, 'https://example.org/'));
    await flush();
    asked[1]?.decide(false);
    expect(await frame.waitForResult(2)).toMatchObject({ ok: true, result: { opened: false } });
    // LR-58: the listener gets the address as the browser opens it, and that address's host.
    frame.send(open(3, 'https:github.com/x'));
    await flush();
    expect(asked[2] === undefined ? undefined : [asked[2].url, asked[2].host]).toEqual([
      'https://github.com/x',
      'github.com',
    ]);
    asked[2]?.decide(false);
    await frame.waitForResult(3);
    // The frame itself never gained a way out (SEC-06).
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
  });

  it('TC-RT-035 refused: without a click, without a listener, while one waits, past 10 a minute, or not https', async () => {
    page = new Page();
    let active = false;
    const { host, frame } = await readyFrame({ userActivation: () => active });
    const asked: { decide: (opened: boolean) => void }[] = [];

    // No listener (e.g. a page that can't ask the user): refused.
    frame.send(open(1, 'https://example.org/'));
    expect(await frame.waitForResult(1)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    host.on('link', (request) => asked.push(request));

    // No click or key press just before: refused, and the user is never asked.
    frame.send(open(2, 'https://example.org/'));
    expect(await frame.waitForResult(2)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(asked).toHaveLength(0);

    // One at a time.
    active = true;
    frame.send(open(3, 'https://example.org/a'));
    frame.send(open(4, 'https://example.org/b'));
    expect(await frame.waitForResult(4)).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED' },
    });
    asked[0]?.decide(false);
    await frame.waitForResult(3);

    // At most FRAME.openLinkPerMinute a minute. LR-58: the three above count, the two refused
    // (no click; one waiting) included, so a pane that keeps asking spends its budget.
    for (let i = 1; i <= FRAME.openLinkPerMinute - 3; i += 1) {
      frame.send(open(10 + i, 'https://example.org/'));
      await flush();
      asked.at(-1)?.decide(false);
      expect((await frame.waitForResult(10 + i)).ok).toBe(true);
    }
    frame.send(open(99, 'https://example.org/'));
    expect(await frame.waitForResult(99)).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED' },
    });

    // Anything but a plain https link never reaches the listener.
    const before = asked.length;
    const bad = [
      'http://example.org/',
      'javascript:alert(1)',
      'data:text/html,hi',
      'https://user:pass@example.org/',
      '//example.org/',
      '/relative',
      `https://example.org/${'a'.repeat(FRAME.linkMaxLength)}`,
    ];
    for (const [i, url] of bad.entries()) {
      frame.send(open(200 + i, url));
      expect(await frame.waitForResult(200 + i), url).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
    }
    expect(asked).toHaveLength(before);
  });

  it('TC-RT-035 a decision after the frame is gone goes nowhere', async () => {
    page = new Page();
    const { host, frame } = await readyFrame({ userActivation: () => true });
    let decide: ((opened: boolean) => void) | undefined;
    host.on('link', (request) => {
      decide = request.decide;
    });
    frame.send(open(1, 'https://example.org/'));
    await flush();
    host.destroy();
    decide?.(true);
    await flush();
    expect(frame.result(1)).toBeUndefined();
  });
});

describe('dash.alert (FR-19, SEC-30)', () => {
  class AlertApi extends StubApi {
    readonly sent: [string, AlertParams][] = [];
    answer: () => Promise<AlertResult> = () => Promise.resolve({ sent: true });
    alert(instanceId: string, alert: AlertParams): Promise<AlertResult> {
      this.sent.push([instanceId, alert]);
      return this.answer();
    }
  }
  const alert = (id: number, params: Record<string, unknown>) => ({
    type: 'rpc',
    id,
    method: 'alert',
    params,
  });

  it('TC-AL-006 a placed pane’s alert goes to the app with its own placement, and the answer comes back', async () => {
    page = new Page();
    const api = new AlertApi();
    const { frame } = await readyFrame({}, api);
    frame.send(alert(1, { title: 'Revenue dropped', body: 'Down 12%', key: 'rev' }));
    expect(await frame.waitForResult(1)).toMatchObject({
      ok: true,
      result: { sent: true },
    });
    expect(api.sent).toEqual([
      [INSTANCE_ID, { title: 'Revenue dropped', body: 'Down 12%', key: 'rev' }],
    ]);
    // The api's refusal reaches the pane with its code.
    api.answer = () => Promise.reject(new HostApiError('RATE_LIMITED', 'too many'));
    frame.send(alert(2, { title: 'again' }));
    expect(await frame.waitForResult(2)).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED' },
    });
  });

  it('TC-AL-006 refused: malformed text, from where the app sends none, past the per-minute limit; preview only logs', async () => {
    page = new Page();
    const api = new AlertApi();
    const { frame } = await readyFrame({}, api);
    for (const [i, bad] of [
      { title: '' },
      { title: 'two\nlines' },
      { title: 'x'.repeat(ALERTS.titleMaxLength + 1) },
      { title: 'ok', to: 'someone@example.com' },
    ].entries()) {
      frame.send(alert(10 + i, bad));
      expect(await frame.waitForResult(10 + i)).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
    }
    for (let i = 0; i < ALERTS.perMinutePerFrame; i += 1) {
      frame.send(alert(20 + i, { title: `n${String(i)}` }));
      expect((await frame.waitForResult(20 + i)).ok).toBe(true);
    }
    frame.send(alert(30, { title: 'one too many' }));
    expect(await frame.waitForResult(30)).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED' },
    });
    expect(api.sent).toHaveLength(ALERTS.perMinutePerFrame);

    // A transport without alerts (a read-only link): FORBIDDEN.
    await page.close();
    page = new Page();
    const link = await readyFrame({}, new StubApi());
    link.frame.send(alert(1, { title: 'from a link' }));
    expect(await link.frame.waitForResult(1)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });

    // The editor preview: written to the console, never sent.
    await page.close();
    page = new Page();
    const previewApi = new AlertApi();
    const preview = await readyFrame(
      { context: { type: 'preview', paneId: INSTANCE_ID }, console: 'editor' },
      previewApi,
    );
    const logs: unknown[] = [];
    preview.host.on('log', (entry) => logs.push(entry.args));
    preview.frame.send(alert(1, { title: 'from the preview' }));
    expect(await preview.frame.waitForResult(1)).toMatchObject({
      ok: true,
      result: { sent: false },
    });
    expect(previewApi.sent).toEqual([]);
    expect(JSON.stringify(logs)).toContain('not sent from the preview: from the preview');
  });
});

describe('zoom gestures on a board (OQ-96)', () => {
  const zoom = (over: Record<string, unknown> = {}) => ({
    type: 'zoom',
    deltaY: -120,
    deltaMode: 0,
    x: 10,
    y: 20,
    ...over,
  });
  /** The ctrl + wheel events that reached the iframe's parent (where the board listens). */
  function wheelsOn(iframe: HTMLIFrameElement) {
    const seen: { deltaY: number; ctrl: boolean }[] = [];
    iframe.parentElement?.addEventListener('wheel', (e) => {
      const w = e;
      seen.push({ deltaY: w.deltaY, ctrl: w.ctrlKey });
    });
    return seen;
  }

  it('TC-RT-053 replayed on the iframe for the board, only when asked and while the pointer is over the pane', async () => {
    page = new Page();
    let over = true;
    const { frame, iframe } = await readyFrame({ zoomGestures: true, pointerOver: () => over });
    const seen = wheelsOn(iframe);
    frame.send(zoom());
    await flush();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.deltaY).toBe(-120);
    // The pointer elsewhere: the pane can't zoom the board by itself.
    over = false;
    frame.send(zoom());
    await flush();
    expect(seen).toHaveLength(1);
    // Malformed: refused like any bad message.
    over = true;
    for (const bad of [
      zoom({ deltaY: 5000 }),
      zoom({ deltaMode: 2 }),
      zoom({ x: -1 }),
      zoom({ extra: 1 }),
    ])
      frame.send(bad);
    await flush();
    expect(seen).toHaveLength(1);
    // At most FRAME.zoomPerSecond a second.
    for (let i = 0; i < FRAME.zoomPerSecond + 20; i += 1) frame.send(zoom());
    await flush();
    expect(seen.length).toBeLessThanOrEqual(FRAME.zoomPerSecond);

    // Without zoomGestures (a dashboard): never replayed.
    await page.close();
    page = new Page();
    const dashboard = await readyFrame({ pointerOver: () => true });
    const none = wheelsOn(dashboard.iframe);
    dashboard.frame.send(zoom());
    await flush();
    expect(none).toEqual([]);
  });
});
