// The in-frame runtime (TDD §6.3). frame.html loads sdk.js, which calls installRuntime(window):
//   1. accept the first `dp:init` from window.parent that carries a port, then stop listening on
//      window for good (TC-RT-020);
//   2. on `boot`: define window.dash, inject the CSS, set the HTML, apply the theme variables, run
//      the pane JS as a module, and reply `ready` once it has run (TC-RT-021);
//   3. forward uncaught errors and unhandled rejections as `error` messages (TC-RT-032), with
//      pane callbacks wrapped so WebKit's muted "Script error." still arrives with its message;
//   4. fire `submit` for the pane's forms, which the sandbox would block first (TC-RT-044);
//   5. answer the host's `snapshot` with a PNG of the frame (FR-16.2, TC-RT-050).
// It never starts in a nested frame, and a frame for a pane someone else wrote runs strictly
// (strict.ts, LR-13).
import type { BootMessage, HostToFrame } from '@dotpane/shared';

import { type CallbackGuard, guardCallbacks } from './callbacks.ts';
import { createDash, type DashController } from './dash.ts';
import { type DirectFetch, hostsFromSearch } from './direct.ts';
import { isErrorLike } from './errors.ts';
import { installForms } from './forms.ts';
import { encode, isInit, parseHostMessage } from './protocol.ts';
import { RpcClient } from './rpc.ts';
import { BLUR_NOTE, createSnapshotter, PRIVATE_SELECTOR } from './snapshot.ts';
import { isNested, isStrictFrame, removeWebRtc, runStrict } from './strict.ts';
import { installZoomGestures } from './zoom.ts';

type RuntimeWindow = Window & typeof globalThis;

export function installRuntime(win: RuntimeWindow): void {
  // LR-13: a pane's own child frame loading sdk.js gets nothing to run.
  if (isNested(win)) return;
  const strict = isStrictFrame(win.location.search);
  // Before any pane code runs; a frame that can't lose them doesn't start.
  if (strict && !removeWebRtc(win)) return;
  installForms(win);
  // Taken before pane code runs, like `direct` below.
  const snapshot = createSnapshotter(win);
  // SEC-27: the hosts this frame was loaded for, and the browser's own fetch, taken before any
  // pane code runs (a pane replacing window.fetch only changes its own calls).
  const hosts = hostsFromSearch(win.location.search);
  const direct: DirectFetch | undefined =
    hosts.length === 0 || typeof win.fetch !== 'function'
      ? undefined
      : { hosts, fetch: win.fetch.bind(win), now: () => Date.now() };
  const onMessage = (event: MessageEvent) => {
    if (event.source !== win.parent || !isInit(event.data)) return;
    const port = event.ports[0];
    if (port === undefined) return;
    win.removeEventListener('message', onMessage);
    connect(win, port, direct, snapshot, strict);
  };
  win.addEventListener('message', onMessage);
}

function errorFields(error: unknown, fallback: string): { message: string; stack?: string } {
  if (isErrorLike(error))
    return typeof error.stack !== 'string'
      ? { message: `${error.name}: ${error.message}` }
      : { message: `${error.name}: ${error.message}`, stack: error.stack };
  return { message: error === undefined ? fallback : describe(error) };
}

/** Text for a thrown non-Error (pane code can throw or reject with anything). */
function describe(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value !== 'object' || value === null) return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

type Snapshot = ReturnType<typeof createSnapshotter>;

function connect(
  win: RuntimeWindow,
  port: MessagePort,
  direct: DirectFetch | undefined,
  snapshot: Snapshot,
  strict: boolean,
): void {
  const rpc = new RpcClient(port, { holdUntilReady: true });
  let controller: DashController | undefined;
  let themeKeys: string[] = [];

  const report = (error: unknown, fallback = 'Uncaught error') => {
    const { message, stack } = errorFields(error, fallback);
    rpc.send(encode.error(message, stack));
  };
  let guard: CallbackGuard | undefined;
  win.addEventListener('error', (event: ErrorEvent) => {
    if (guard?.skip(event) === true) return;
    report(event.error ?? event.message, event.message);
  });
  win.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    report(event.reason, 'Unhandled promise rejection');
  });

  const applyTheme = (theme: Record<string, string>) => {
    const style = win.document.documentElement.style;
    for (const key of themeKeys) if (!(key in theme)) style.removeProperty(key);
    for (const [key, value] of Object.entries(theme)) style.setProperty(key, value);
    themeKeys = Object.keys(theme);
  };

  const boot = (message: BootMessage) => {
    controller = createDash(
      {
        props: Object.freeze({ ...message.props }),
        theme: Object.freeze({ ...message.theme }),
        size: message.size,
        visible: message.visible,
        minRefreshSeconds: message.limits.minRefreshSeconds,
      },
      rpc,
      {
        report: (e) => {
          report(e);
        },
        warn: (e) => {
          console.warn('[dash]', e);
        },
      },
      direct,
    );
    Object.defineProperty(win, 'dash', { value: controller.dash, enumerable: true });

    const doc = win.document;
    const style = doc.createElement('style');
    style.textContent = message.css;
    doc.head.append(style);
    // FR-17.5: on a read-only link with blurring on, values the pane marks private are blurred.
    // After the pane's own styles, so an ordinary rule of the pane's doesn't undo it.
    if (message.blurPrivate === true) {
      const blur = doc.createElement('style');
      // OQ-116 (screen 20): a pane with something blurred says why, in a corner, so a smudged
      // number doesn't read as a broken pane. Only where there is something private to blur.
      blur.textContent =
        `${PRIVATE_SELECTOR} { filter: blur(6px) !important; }\n` +
        `html:has(${PRIVATE_SELECTOR})::after { ${BLUR_NOTE} }`;
      doc.head.append(blur);
    }
    // OQ-96: on a board, zoom gestures over the pane go to the board.
    if (message.zoomGestures === true)
      installZoomGestures(win, (zoom) => {
        rpc.send(zoom);
      });
    const root = doc.getElementById('pane-root') ?? doc.body.appendChild(doc.createElement('div'));
    root.id = 'pane-root';
    root.innerHTML = message.html;
    applyTheme(message.theme);

    // The pane's module, then a marker module that runs after it (in-order execution of
    // non-async scripts), even if the pane's module throws.
    const key = `__dpReady${Math.random().toString(36).slice(2)}`;
    Object.defineProperty(win, key, {
      configurable: true,
      value: () => {
        Reflect.deleteProperty(win, key);
        rpc.ready();
      },
    });
    guard = guardCallbacks(win, (error) => {
      report(error);
    });
    if (strict) {
      // LR-13: no inline script may run in this frame; the code runs through eval instead.
      Reflect.deleteProperty(win, key);
      try {
        runStrict(win, message.js).catch((e: unknown) => {
          report(e, 'Unhandled promise rejection');
        });
      } catch (e) {
        report(e);
      }
      rpc.ready();
      return;
    }
    for (const text of [message.js, `globalThis[${JSON.stringify(key)}]?.();`]) {
      const script = doc.createElement('script');
      script.type = 'module';
      script.async = false;
      script.textContent = text;
      doc.body.append(script);
    }
  };

  port.onmessage = (event: MessageEvent) => {
    const message: HostToFrame | undefined = parseHostMessage(event.data);
    if (message === undefined) return;
    if (message.type === 'result') {
      rpc.settle(message);
      return;
    }
    if (message.type === 'boot') {
      if (controller === undefined) boot(message);
      return;
    }
    if (message.type === 'snapshot') {
      const { id } = message;
      if (controller === undefined) {
        rpc.send(encode.snapshot(id, undefined));
        return;
      }
      snapshot(message.scale, message.hidePrivate).then(
        (image) => {
          rpc.send(encode.snapshot(id, image));
        },
        () => {
          rpc.send(encode.snapshot(id, undefined));
        },
      );
      return;
    }
    if (controller === undefined) return;
    switch (message.type) {
      case 'props':
        controller.setProps(message.props);
        break;
      case 'resize':
        controller.setSize(message.size);
        break;
      case 'visibility':
        controller.setVisible(message.visible);
        break;
      case 'event':
        controller.deliver(message.event, message.payload);
        break;
      case 'theme':
        controller.setTheme(message.theme);
        applyTheme(message.theme);
        break;
    }
  };
}
