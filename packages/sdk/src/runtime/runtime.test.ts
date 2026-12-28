// TC-RT-021 (boot), TC-RT-032 (error forwarding) and the host → frame messages after boot.
import { afterEach, describe, expect, it } from 'vitest';

import { BOOT, Frame, settle } from './frame-testing.ts';

let frame: Frame;
afterEach(async () => {
  await frame.close();
});

describe('boot', () => {
  it('TC-RT-021 injects css, html and theme, runs the js as a module, then sends ready', async () => {
    frame = new Frame();
    const { win } = frame;
    const host = await frame.boot({
      ...BOOT,
      js: 'window.ranWith = dash.props.a; window.rootText = document.getElementById("hello").textContent;',
    });
    expect(host).toBeDefined();
    const doc = win.document;
    expect([...doc.querySelectorAll('style')].some((s) => s.textContent === BOOT.css)).toBe(true);
    expect(doc.getElementById('pane-root')?.innerHTML).toBe(BOOT.html);
    const rootStyle = doc.documentElement.style;
    expect(rootStyle.getPropertyValue('--dash-bg')).toBe('#fff');
    expect(rootStyle.getPropertyValue('--dash-text')).toBe('#111');
    const scripts = [...doc.querySelectorAll('script')];
    expect(scripts.map((s) => s.type)).toEqual(['module', 'module']);
    expect(scripts[0]?.textContent).toContain('window.ranWith');
    // `ready` arrived only after the pane module had run.
    const w = win as unknown as Record<string, unknown>;
    expect([w['ranWith'], w['rootText']]).toEqual([1, 'hello']);
    expect(frame.received.filter((m) => m.type === 'ready')).toHaveLength(1);
    // The one-shot ready hook is gone.
    expect(Object.keys(w).some((k) => k.startsWith('__dpReady'))).toBe(false);
  });

  it('module-scope dash calls wait for ready, then follow it in order (the host rejects earlier RPCs, TC-RT-007)', async () => {
    frame = new Frame();
    await frame.boot({
      ...BOOT,
      js: 'dash.log("top"); dash.fetch("https://x.example.org/").catch(() => {}); window.ran = true;',
    });
    await frame.waitFor((m) => m.type === 'rpc' && m.method === 'fetch');
    const order = frame.received.map((m) => (m.type === 'rpc' ? m.method : m.type));
    expect(order).toEqual(['ready', 'log', 'fetch']);
  });

  it('TC-SH-015 blurPrivate blurs [data-dash-private] after the pane’s own styles; without it, nothing (FR-17.5)', async () => {
    frame = new Frame();
    await frame.boot({ ...BOOT, blurPrivate: true });
    const styles = [...frame.win.document.querySelectorAll('style')].map((x) => x.textContent);
    const [blur = '', note = ''] = (styles.at(-1) ?? '').split('\n');
    expect(blur).toBe('[data-dash-private] { filter: blur(6px) !important; }');
    // OQ-116: and a note in the corner, only while the pane has something private.
    expect(note).toMatch(
      /^html:has\(\[data-dash-private\]\)::after \{ content: 'Blurred by the owner'; position: fixed; /u,
    );
    expect(note).toContain('pointer-events: none;');
    expect(styles.indexOf(BOOT.css)).toBeLessThan(styles.length - 1);
    await frame.close();
    frame = new Frame();
    await frame.boot({ ...BOOT });
    expect(
      [...frame.win.document.querySelectorAll('style')].some((x) =>
        x.textContent.includes('blur('),
      ),
    ).toBe(false);
  });

  it('window.dash cannot be replaced by pane code', async () => {
    frame = new Frame();
    await frame.boot({
      ...BOOT,
      js: 'try { window.dash = 1; } catch {} window.same = typeof dash.fetch;',
    });
    expect((frame.win as unknown as Record<string, unknown>)['same']).toBe('function');
    expect(Object.getOwnPropertyDescriptor(frame.win, 'dash')?.writable).toBe(false);
  });

  it('creates #pane-root when the document has none; a second boot is ignored', async () => {
    frame = new Frame();
    frame.win.document.getElementById('pane-root')?.remove();
    const host = await frame.boot();
    expect(frame.win.document.getElementById('pane-root')?.innerHTML).toBe(BOOT.html);
    host.postMessage({ ...BOOT, html: '<b>again</b>' });
    await settle();
    expect(frame.win.document.getElementById('pane-root')?.innerHTML).toBe(BOOT.html);
  });
});

describe('after boot', () => {
  it('applies props, resize, visibility, events and theme; ignores invalid messages', async () => {
    frame = new Frame();
    const host = await frame.boot({
      ...BOOT,
      js: `
        window.seen = [];
        dash.onProps((p) => seen.push(['props', p.a]));
        dash.onResize((s) => seen.push(['resize', s.cols]));
        dash.on('tick', (p) => seen.push(['event', p]));
      `,
    });
    host.postMessage({ type: 'props', props: { a: 2 } });
    host.postMessage({ type: 'resize', size: { cols: 6, rows: 3, width: 400, height: 200 } });
    host.postMessage({ type: 'event', event: 'tick', payload: 7 });
    host.postMessage({ type: 'visibility', visible: false });
    host.postMessage({ type: 'theme', theme: { '--dash-accent': 'blue' } });
    host.postMessage({ type: 'props', props: { a: 3 }, extra: true }); // invalid: ignored
    host.postMessage('junk');
    await settle();
    const w = frame.win as unknown as { seen: unknown[]; dash: Dash };
    expect(w.seen).toEqual([
      ['props', 2],
      ['resize', 6],
      ['event', 7],
    ]);
    expect(w.dash.props).toEqual({ a: 2 });
    const style = frame.win.document.documentElement.style;
    expect(style.getPropertyValue('--dash-accent')).toBe('blue');
    expect(style.getPropertyValue('--dash-bg')).toBe(''); // replaced, not merged
    expect(w.dash.theme).toEqual({ '--dash-accent': 'blue' });
  });

  it('messages before boot are ignored, results are matched by id', async () => {
    frame = new Frame();
    const port = frame.channel();
    frame.post({ type: 'dp:init', protocol: 1 }, frame.parent, [port]);
    const host = (port as MessagePort & { host: MessagePort }).host;
    host.postMessage({ type: 'props', props: { a: 9 } });
    host.postMessage({ type: 'result', id: 1, ok: true });
    host.postMessage(BOOT);
    await frame.waitFor((m) => m.type === 'ready');
    expect((frame.win as unknown as { dash: Dash }).dash.props).toEqual({ a: 1 });
  });
});

describe('error forwarding', () => {
  // happy-dom doesn't raise window `error` events for script errors, so the events a browser
  // raises are dispatched directly; the real-browser path is TC-E2E-023 (`throws` fixtures).
  it('TC-RT-032 module-scope throw, timer throw and unhandled rejection → three error messages', async () => {
    frame = new Frame();
    await frame.boot();
    const win = frame.win;
    const ErrorEventCtor = win.ErrorEvent;
    const moduleError = new Error('at module scope');
    win.dispatchEvent(
      new ErrorEventCtor('error', { error: moduleError, message: 'Uncaught Error' }),
    );
    const timerError = new TypeError('in a timer');
    win.dispatchEvent(new ErrorEventCtor('error', { error: timerError, message: 'x' }));
    const rejection = Object.assign(new win.Event('unhandledrejection'), {
      reason: new RangeError('rejected'),
    });
    win.dispatchEvent(rejection);
    await settle();
    const errors = frame.received.filter((m) => m.type === 'error');
    expect(errors.map((e) => e.message)).toEqual([
      'Error: at module scope',
      'TypeError: in a timer',
      'RangeError: rejected',
    ]);
    expect(errors.every((e) => typeof e.stack === 'string' && e.stack.length > 0)).toBe(true);
  });

  it('describes non-Error throws and rejections', async () => {
    frame = new Frame();
    await frame.boot();
    const win = frame.win;
    const ErrorEventCtor = win.ErrorEvent;
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    win.dispatchEvent(new ErrorEventCtor('error', { message: 'Script error.' }));
    for (const reason of ['plain', { code: 1 }, 5, cyclic, undefined, null])
      win.dispatchEvent(Object.assign(new win.Event('unhandledrejection'), { reason }));
    await settle();
    expect(frame.received.filter((m) => m.type === 'error').map((e) => e.message)).toEqual([
      'Script error.',
      'plain',
      '{"code":1}',
      '5',
      '[object Object]',
      'Unhandled promise rejection',
      'null',
    ]);
  });

  it('callback throws (timer, interval, frame, microtask, listener) arrive with their message, once (WebKit mutes them, OQ-74)', async () => {
    frame = new Frame();
    await frame.boot({
      ...BOOT,
      js: [
        'setTimeout(() => { throw new Error("from timeout"); }, 0);',
        'const id = setInterval(() => { clearInterval(id); throw new Error("from interval"); }, 0);',
        'requestAnimationFrame(() => { throw new Error("from frame"); });',
        'queueMicrotask(() => { throw new Error("from microtask"); });',
        'document.body.addEventListener("dp-x", () => { throw new Error("from listener"); });',
        'document.body.addEventListener("dp-x", { handleEvent() { throw new Error("from handleEvent"); } });',
        'setTimeout(() => document.body.dispatchEvent(new Event("dp-x")), 5);',
      ].join('\n'),
    });
    await frame.waitFor(() => frame.received.filter((m) => m.type === 'error').length >= 6);
    await settle();
    const messages = frame.received.filter((m) => m.type === 'error').map((e) => e.message);
    expect([...messages].sort()).toEqual(
      [
        'Error: from frame',
        'Error: from handleEvent',
        'Error: from interval',
        'Error: from listener',
        'Error: from microtask',
        'Error: from timeout',
      ].sort(),
    );
  });

  it('the window error event that follows a reported throw is skipped; a later one is not', async () => {
    frame = new Frame();
    await frame.boot({
      ...BOOT,
      js: [
        'window.errorEvents = 0;',
        'window.addEventListener("error", () => { window.errorEvents += 1; });',
        'document.body.addEventListener("dp-x", () => { throw new Error("from listener"); });',
        // happy-dom, like a browser, raises a window `error` event for the listener's throw.
        'setTimeout(() => document.body.dispatchEvent(new Event("dp-x")), 0);',
        'setTimeout(() => window.dispatchEvent(new ErrorEvent("error", { message: "unrelated" })), 10);',
      ].join('\n'),
    });
    await frame.waitFor((m) => m.type === 'error' && m.message === 'unrelated');
    expect((frame.win as unknown as { errorEvents: number }).errorEvents).toBe(2);
    expect(frame.received.filter((m) => m.type === 'error').map((e) => e.message)).toEqual([
      'Error: from listener',
      'unrelated',
    ]);
  });

  it('wrapped listeners can still be removed; this and arguments are passed through', async () => {
    frame = new Frame();
    await frame.boot({
      ...BOOT,
      js: [
        'const calls = [];',
        'function onX(event) { calls.push([this === document.body, event.type]); }',
        'document.body.addEventListener("dp-x", onX);',
        'document.body.dispatchEvent(new Event("dp-x"));',
        'document.body.removeEventListener("dp-x", onX);',
        'document.body.dispatchEvent(new Event("dp-x"));',
        'setTimeout((a, b) => { window.timerArgs = [a, b]; }, 0, 1, 2);',
        'window.calls = calls;',
      ].join('\n'),
    });
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const w = frame.win as unknown as Record<string, unknown>;
    expect(w['calls']).toEqual([[true, 'dp-x']]);
    expect(w['timerArgs']).toEqual([1, 2]);
  });

  it('refresh callback errors are forwarded too', async () => {
    frame = new Frame();
    await frame.boot({
      ...BOOT,
      js: 'dash.refresh(15, () => { throw new Error("refresh failed"); });',
    });
    await frame.waitFor((m) => m.type === 'error');
    expect(frame.received.find((m) => m.type === 'error')).toMatchObject({
      message: 'Error: refresh failed',
    });
  });
});

describe('zoom gestures on a board (OQ-96)', () => {
  const zooms = () => frame.received.filter((m) => m.type === 'zoom');
  // happy-dom's WheelEvent drops modifier keys and positions: set them as a browser would.
  const wheel = (init: WheelEventInit) => {
    const event = new frame.win.WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
    for (const [key, value] of Object.entries({
      ctrlKey: init.ctrlKey ?? false,
      metaKey: init.metaKey ?? false,
      deltaY: init.deltaY ?? 0,
      deltaMode: init.deltaMode ?? 0,
      clientX: init.clientX ?? 0,
      clientY: init.clientY ?? 0,
    }))
      Object.defineProperty(event, key, { value });
    return event;
  };

  it('TC-RT-052 Ctrl/⌘ + scroll and a pinch over the pane go to the host; nothing else does', async () => {
    frame = new Frame();
    await frame.boot({
      ...BOOT,
      zoomGestures: true,
      html: '<div id="own">own</div><div id="other">other</div>',
      js: "document.getElementById('own').addEventListener('wheel', (e) => e.preventDefault(), { passive: false });",
    });
    const other = frame.win.document.getElementById('other');
    const own = frame.win.document.getElementById('own');
    const ctrl = wheel({ deltaY: 40, ctrlKey: true, clientX: 12, clientY: 30 });
    other?.dispatchEvent(ctrl);
    expect(ctrl.defaultPrevented).toBe(true);
    other?.dispatchEvent(wheel({ deltaY: 5000, metaKey: true, deltaMode: 1 }));
    // A plain scroll stays the pane's, and so does a gesture the pane handles itself.
    other?.dispatchEvent(wheel({ deltaY: 40 }));
    own?.dispatchEvent(wheel({ deltaY: 40, ctrlKey: true }));
    // Safari's pinch: scale 2 since the start is a zoom in.
    const start = new frame.win.Event('gesturestart', { cancelable: true });
    frame.win.document.dispatchEvent(start);
    const change = Object.assign(new frame.win.Event('gesturechange', { cancelable: true }), {
      scale: 2,
      clientX: 5,
      clientY: 6,
    });
    frame.win.document.dispatchEvent(change);
    expect(change.defaultPrevented).toBe(true);
    await settle();
    const sent = zooms();
    expect(sent.slice(0, 2)).toEqual([
      { type: 'zoom', deltaY: 40, deltaMode: 0, x: 12, y: 30 },
      { type: 'zoom', deltaY: 1000, deltaMode: 1, x: 0, y: 0 },
    ]);
    expect(sent).toHaveLength(3);
    expect(sent[2]).toMatchObject({ type: 'zoom', deltaMode: 0, x: 5, y: 6 });
    expect((sent[2] as { deltaY: number }).deltaY).toBeCloseTo(-Math.log(2) / 0.0025, 5);
  });

  it('TC-RT-052 without zoomGestures (a dashboard), Ctrl + scroll stays in the pane', async () => {
    frame = new Frame();
    await frame.boot({ ...BOOT });
    const ctrl = wheel({ deltaY: 40, ctrlKey: true });
    frame.win.document.body.dispatchEvent(ctrl);
    expect(ctrl.defaultPrevented).toBe(false);
    await settle();
    expect(zooms()).toEqual([]);
  });
});
