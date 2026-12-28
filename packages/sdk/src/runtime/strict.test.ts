// TC-RT-058 (LR-13, SEC-07, SEC-32): a frame for a pane someone else wrote (`pic=net`) has no
// WebRTC, runs the pane's code through eval with no inline script, and sdk.js never starts in a
// nested frame. The CSP half (no inline script, no CDN) is TC-HDR-010; the browsers' half is
// TC-HP-018.
import { afterEach, describe, expect, it } from 'vitest';

import { BOOT, Frame, type FrameWindow, settle } from './frame-testing.ts';
import { isNested, isSiteFrame, isStrictFrame, WEBRTC_GLOBALS } from './strict.ts';

let frame: Frame | undefined;
afterEach(async () => {
  await frame?.close();
  frame = undefined;
});

/** Stand-ins for the browser's constructors (happy-dom has none). */
const withWebRtc = (win: FrameWindow) => {
  for (const name of WEBRTC_GLOBALS)
    Object.defineProperty(win, name, {
      value: function FakePeerConnection() {
        return undefined;
      },
      configurable: true,
      writable: true,
      enumerable: false,
    });
};
const globals = (win: FrameWindow) => win as unknown as Record<string, unknown>;
const errors = (f: Frame) => f.received.flatMap((m) => (m.type === 'error' ? [m.message] : []));

describe('TC-RT-058 a pane someone else wrote (LR-13)', () => {
  it('only `pic=net` makes a frame strict', () => {
    expect(isStrictFrame('?net=a.example.com&pic=net')).toBe(true);
    expect(isStrictFrame('?pic=net')).toBe(true);
    for (const search of ['', '?net=a.example.com', '?pic=any', '?pic=NET'])
      expect(isStrictFrame(search), search).toBe(false);
  });

  it('has no WebRTC, and its code runs through eval with no script element', async () => {
    frame = new Frame({ search: '?pic=net', before: withWebRtc });
    const w = globals(frame.win);
    for (const name of WEBRTC_GLOBALS) expect(w[name], name).toBeUndefined();
    await frame.boot({
      ...BOOT,
      js: [
        'window.ranWith = dash.props.a;',
        'window.strictThis = this === undefined;',
        'window.rtc = typeof RTCPeerConnection;',
        'await Promise.resolve();',
        'window.afterAwait = document.getElementById("hello").textContent;',
      ].join('\n'),
    });
    await settle();
    expect([w['ranWith'], w['strictThis'], w['rtc'], w['afterAwait']]).toEqual([
      1,
      true,
      'undefined',
      'hello',
    ]);
    expect(frame.win.document.querySelectorAll('script')).toHaveLength(0);
    expect(frame.received.filter((m) => m.type === 'ready')).toHaveLength(1);
    expect(Object.keys(w).some((k) => k.startsWith('__dpReady'))).toBe(false);
    expect(errors(frame)).toEqual([]);
  });

  it('a syntax error, a throw and a rejection are reported like any pane error', async () => {
    for (const [js, expected] of [
      ["import x from 'https://cdn.example.com/x.js';", 'SyntaxError'],
      ["throw new Error('boom');", 'Error: boom'],
      ["await Promise.reject(new TypeError('later'));", 'TypeError: later'],
    ] as const) {
      frame = new Frame({ search: '?pic=net' });
      await frame.boot({ ...BOOT, js });
      await frame.waitFor((m) => m.type === 'error');
      expect(errors(frame)[0], js).toContain(expected);
      await frame.close();
      frame = undefined;
    }
  });

  it('the user’s own pane is unchanged: WebRTC stays, and its code is a module script', async () => {
    frame = new Frame({ search: '?net=a.example.com', before: withWebRtc });
    const w = globals(frame.win);
    for (const name of WEBRTC_GLOBALS) expect(typeof w[name], name).toBe('function');
    await frame.boot({ ...BOOT, js: 'window.ran = true;' });
    expect(w['ran']).toBe(true);
    expect([...frame.win.document.querySelectorAll('script')].map((s) => s.type)).toEqual([
      'module',
      'module',
    ]);
  });

  it('sdk.js in a frame inside a frame never starts, so a pane’s child frame gets nothing', async () => {
    for (const search of ['?pic=net', '']) {
      frame = new Frame({ search, nested: true });
      const port = frame.channel();
      frame.post({ type: 'dp:init', protocol: 1 }, frame.parent, [port]);
      (port as MessagePort & { host: MessagePort }).host.postMessage({
        ...BOOT,
        js: 'window.ran = true;',
      });
      await settle();
      expect(globals(frame.win)['ran'], search).toBeUndefined();
      expect(globals(frame.win)['dash'], search).toBeUndefined();
      expect(frame.received, search).toEqual([]);
      await frame.close();
      frame = undefined;
    }
  });
  it('TC-RT-060 under the public site, only a public-canvas frame the app placed starts; a pane’s child never does (OQ-147)', async () => {
    // The app's wall window inside the site: the frame is two deep, asked for with
    // `pic=net&in=site`. It starts, strict: WebRTC is gone before its code runs.
    frame = new Frame({ search: '?pic=net&in=site', underSite: true, before: withWebRtc });
    const w = globals(frame.win);
    for (const name of WEBRTC_GLOBALS) expect(w[name], name).toBeUndefined();
    await frame.boot({ ...BOOT, js: 'window.ran = typeof RTCPeerConnection;' });
    expect(w['ran']).toBe('undefined');
    expect(frame.win.document.querySelectorAll('script')).toHaveLength(0);
    expect(frame.received.filter((m) => m.type === 'ready')).toHaveLength(1);
    await frame.close();
    frame = undefined;

    // Two deep without that address (a frame for any other pane), and a pane's own child under
    // the site, whatever its address says: nothing starts and nothing is sent.
    for (const options of [
      { search: '?pic=net', underSite: true },
      { search: '?in=site', underSite: true },
      { search: '?net=a.example.com&in=site', underSite: true },
      { search: '', underSite: true },
      { search: '?pic=net&in=site', underSite: true, nested: true },
      { search: '?pic=net&in=site', nested: true },
    ]) {
      const label = JSON.stringify(options);
      frame = new Frame({ ...options, before: withWebRtc });
      const port = frame.channel();
      frame.post({ type: 'dp:init', protocol: 1 }, frame.parent, [port]);
      (port as MessagePort & { host: MessagePort }).host.postMessage({
        ...BOOT,
        js: 'window.ran = true;',
      });
      await settle();
      expect(globals(frame.win)['ran'], label).toBeUndefined();
      expect(globals(frame.win)['dash'], label).toBeUndefined();
      expect(frame.received, label).toEqual([]);
      await frame.close();
      frame = undefined;
    }
  });

  it('TC-RT-060 the guard itself: one page between the frame and the top, a served document, and both words in its address', () => {
    const top = { name: 'site' };
    const app = { name: 'app', parent: top };
    const pane = { name: 'pane', parent: app };
    const at = (parent: object, href: string) =>
      ({ parent, top, location: new URL(href) }) as unknown as Window;
    const SITE_FRAME = 'https://uc.test/runtime/v1/b/frame.html?pic=net&in=site';
    // Directly under the top page: the app's own frames, as ever.
    expect(isNested({ parent: top, top, location: new URL(SITE_FRAME) } as unknown as Window)).toBe(
      false,
    );
    expect(isNested(at(app, SITE_FRAME))).toBe(false);
    // One page further down: a pane's child, or the app's page nested deeper than the site.
    expect(isNested(at(pane, SITE_FRAME))).toBe(true);
    // An `about:` document is all a pane can frame; its address proves nothing.
    for (const href of ['about:blank?pic=net&in=site', 'about:srcdoc', 'blob:https://uc.test/x'])
      expect(isNested(at(app, href)), href).toBe(true);
    for (const search of ['?in=site', '?pic=net', '?pic=net&in=app', '?pic=any&in=site', ''])
      expect(isNested(at(app, `https://uc.test/runtime/v1/b/frame.html${search}`)), search).toBe(
        true,
      );
    // A page that can't be looked at is not the app's.
    const hidden = {
      top,
      location: new URL(SITE_FRAME),
      get parent(): never {
        throw new Error('blocked');
      },
    } as unknown as Window;
    expect(isNested(hidden)).toBe(true);
    expect(isSiteFrame(new URL(SITE_FRAME))).toBe(true);
    expect(isSiteFrame({ protocol: 'about:', search: '?pic=net&in=site' })).toBe(false);
  });
});
