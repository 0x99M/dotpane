// LR-13 (OQ-114, SEC-07, SEC-32): a pane whose code someone else wrote (the frame URL has
// `pic=net`) must not reach a server it doesn't declare. Every route but WebRTC is closed by the
// frame's CSP, and no browser's CSP can block WebRTC yet (TDD §19). So for those frames:
//   - usercontent's CSP has no 'unsafe-inline' and no CDN in `script-src`, so no inline script,
//     event handler attribute or `javascript:` URL runs, in this frame or in any child frame it
//     makes (an `srcdoc` or `about:blank` child inherits the policy, and has its own opaque origin,
//     so this frame can't reach into it);
//   - the SDK refuses to start in a nested frame, so loading sdk.js into a child runs nothing;
//   - the WebRTC constructors are removed from this frame before the pane's code runs;
//   - the pane's code runs through `eval` (the CSP keeps 'unsafe-eval'), as the body of an async
//     function in strict mode, so top-level `await` still works. `import` and `export` don't.
// The user's own panes and Gallery copies are unchanged.

type RuntimeWindow = Window & typeof globalThis;

/** The frame URL's `pic=net`: usercontent gave this frame the strict policy. */
export function isStrictFrame(search: string): boolean {
  return new URLSearchParams(search).get('pic') === 'net';
}

/**
 * OQ-147: the frame URL's `pic=net&in=site`, on a document that came from a server. usercontent
 * answers that address only for a frame of the public canvas (no hosts, the strict policy), and
 * allows the public site above the app for it. A pane's own child frame can't be one: a pane's
 * policy lets it frame no address at all (`frame-src 'none'`), only `about:` documents.
 */
export function isSiteFrame(location: { protocol: string; search: string }): boolean {
  if (location.protocol !== 'https:' && location.protocol !== 'http:') return false;
  const query = new URLSearchParams(location.search);
  return query.get('pic') === 'net' && query.get('in') === 'site';
}

/**
 * A frame inside a frame: a pane's own child, never a frame the app placed. The app places a
 * frame directly under the top page, with one exception (OQ-147): its wall window is itself
 * shown inside the public site, so a frame it places there has exactly one page, the app's,
 * between it and the top. That is taken only for a frame asked for as `isSiteFrame`, which is
 * strict, so WebRTC is gone before any code runs there (LR-13).
 */
export function isNested(win: Window): boolean {
  try {
    if (win.parent === win.top) return false;
    return !(isSiteFrame(win.location) && win.parent.parent === win.top);
  } catch {
    return true;
  }
}

/** Every name a browser has used for a WebRTC connection. */
export const WEBRTC_GLOBALS = [
  'RTCPeerConnection',
  'webkitRTCPeerConnection',
  'mozRTCPeerConnection',
] as const;

/**
 * Removes the WebRTC constructors from the frame. They are configurable properties of the
 * window; where one isn't, it is overwritten, and if that fails too the frame doesn't start.
 */
export function removeWebRtc(win: RuntimeWindow): boolean {
  const target = win as unknown as Record<string, unknown>;
  for (const name of WEBRTC_GLOBALS) {
    if (!(name in target)) continue;
    if (!Reflect.deleteProperty(target, name))
      try {
        Object.defineProperty(target, name, { value: undefined, configurable: false });
      } catch {
        return false;
      }
    if (target[name] !== undefined) return false;
  }
  return true;
}

/**
 * Runs the pane's code as the body of an async function in strict mode, through the window's
 * own eval (indirect, so it sees only globals). A syntax error throws here; an error while it
 * runs rejects the returned promise.
 */
export function runStrict(win: RuntimeWindow, js: string): Promise<unknown> {
  const indirectEval = win.eval;
  // The newline before `}` ends a trailing line comment in the pane's code.
  const fn = indirectEval(
    `(async function () {\n'use strict';\n${js}\n})`,
  ) as () => Promise<unknown>;
  return fn.call(undefined);
}
