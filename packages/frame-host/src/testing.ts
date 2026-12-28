// Test helpers: a happy-dom page with a FrameHost, a stub HostApi that records calls, and the
// frame's end of the channel. Unit and security tests only.
import type { HostToFrame, JsonValue, ProxyRequest, ProxyResponse } from '@dotpane/shared';
import { Window as HappyWindow } from 'happy-dom';

import type { HostApi } from './api.ts';
import { FrameHost, type MountOptions } from './frame-host.ts';

export const RUNTIME_URL = 'https://uc.test/runtime/v1/0123456789abcdef/frame.html';
export const INSTANCE_ID = '0192f0a0-0000-7000-8000-000000000001';

export interface ApiCall {
  method: string;
  args: unknown[];
}

/** A HostApi that records every call. `proxy` answers with `respond` (default: 200 "ok"). */
export class StubApi implements HostApi {
  readonly calls: ApiCall[] = [];
  respond: (request: ProxyRequest) => Promise<ProxyResponse> = () =>
    Promise.resolve({
      status: 200,
      statusText: 'OK',
      headers: [['content-type', 'text/plain']],
      body: 'ok',
      bodyEncoding: 'text',
      fromCache: false,
      durationMs: 5,
    });
  readonly values = new Map<string, JsonValue>();

  proxy(request: ProxyRequest): Promise<ProxyResponse> {
    this.calls.push({ method: 'proxy', args: [request] });
    return this.respond(request);
  }

  readonly storage = {
    get: (instanceId: string, key: string) => {
      this.calls.push({ method: 'storage.get', args: [instanceId, key] });
      return Promise.resolve(this.values.get(key));
    },
    set: (instanceId: string, key: string, value: JsonValue) => {
      this.calls.push({ method: 'storage.set', args: [instanceId, key, value] });
      this.values.set(key, value);
      return Promise.resolve();
    },
    remove: (instanceId: string, key: string) => {
      this.calls.push({ method: 'storage.remove', args: [instanceId, key] });
      this.values.delete(key);
      return Promise.resolve();
    },
    keys: (instanceId: string) => {
      this.calls.push({ method: 'storage.keys', args: [instanceId] });
      return Promise.resolve([...this.values.keys()]);
    },
  };
}

type Listener = (entries: { isIntersecting: boolean }[]) => void;

/** One page (a fresh happy-dom window) that can hold several frames. */
export class Page {
  readonly win: HappyWindow;
  readonly doc: Document;
  readonly observers: Listener[] = [];
  readonly warnings: string[] = [];
  readonly debugs: unknown[][] = [];
  readonly logger = {
    warn: (...args: unknown[]) => this.warnings.push(args.map(String).join(' ')),
    debug: (...args: unknown[]) => this.debugs.push(args),
  };
  #hidden = false;
  readonly #channels: MessagePort[] = [];

  constructor() {
    const noop = () => undefined;
    const silent = { log: noop, warn: noop, error: noop, info: noop, debug: noop };
    // Iframe page loading is off by default in happy-dom: frames never load real pages here.
    this.win = new HappyWindow({
      url: 'https://app.test/canvas/1',
      console: silent as unknown as Console,
    });
    this.doc = this.win.document as unknown as Document;
    const observers = this.observers;
    Object.defineProperty(this.win, 'IntersectionObserver', {
      configurable: true,
      value: class {
        constructor(cb: Listener) {
          observers.push(cb);
        }
        observe = noop;
        disconnect = noop;
      },
    });
    Object.defineProperty(this.doc, 'hidden', { configurable: true, get: () => this.#hidden });
  }

  setHidden(hidden: boolean): void {
    this.#hidden = hidden;
    this.doc.dispatchEvent(new this.win.Event('visibilitychange') as unknown as Event);
  }

  /** Mounts a FrameHost, fires its first `load`, and returns the frame side of the channel. */
  mount(overrides: Partial<MountOptions> = {}, api = new StubApi()) {
    const host = new FrameHost();
    const container = this.doc.createElement('div');
    this.doc.body.append(container);
    const options: MountOptions = {
      runtimeUrl: RUNTIME_URL,
      title: 'Test pane',
      context: { type: 'instance', instanceId: INSTANCE_ID },
      code: { html: '<p>hi</p>', css: 'p{}', js: 'dash.log(1)' },
      props: { a: 1 },
      theme: { '--dash-bg': '#fff' },
      size: { cols: 4, rows: 3, width: 300, height: 200 },
      limits: { minRefreshSeconds: 15 },
      api,
      console: 'editor',
      logger: this.logger,
      ...overrides,
    };
    const iframe = host.mount(container, options);
    const frame = new FakeFrame();
    const inits: { message: unknown; origin: string }[] = [];
    Object.defineProperty(iframe, 'contentWindow', {
      configurable: true,
      value: {
        postMessage: (message: unknown, origin: string, transfer: MessagePort[]) => {
          inits.push({ message, origin });
          const port = transfer[0];
          if (port !== undefined) {
            frame.attach(port);
            this.#channels.push(port);
          }
        },
      },
    });
    const load = () => iframe.dispatchEvent(new this.win.Event('load') as unknown as Event);
    return { host, iframe, frame, api, inits, load, options, container };
  }

  async close(): Promise<void> {
    for (const port of this.#channels) port.close();
    await this.win.happyDOM.close();
  }
}

/** The pane frame's end of the MessageChannel. */
export class FakeFrame {
  port: MessagePort | undefined;
  readonly received: HostToFrame[] = [];
  #waiters: (() => void)[] = [];

  attach(port: MessagePort): void {
    this.port = port;
    port.onmessage = (event: MessageEvent) => {
      this.received.push(event.data as HostToFrame);
      for (const w of this.#waiters.splice(0)) w();
    };
  }

  send(message: unknown): void {
    if (this.port === undefined) throw new Error('not attached');
    this.port.postMessage(message);
  }

  results(): Extract<HostToFrame, { type: 'result' }>[] {
    return this.received.filter(
      (m): m is Extract<HostToFrame, { type: 'result' }> => m.type === 'result',
    );
  }

  result(id: number) {
    return this.results().find((r) => r.id === id);
  }

  async waitFor(predicate: (m: HostToFrame) => boolean, ms = 2000): Promise<HostToFrame> {
    const deadline = Date.now() + ms;
    for (;;) {
      const found = this.received.find(predicate);
      if (found !== undefined) return found;
      if (Date.now() > deadline) throw new Error('timed out waiting for a host message');
      await new Promise<void>((resolve) => {
        this.#waiters.push(resolve);
        setTimeout(resolve, 20);
      });
    }
  }

  waitForResult(id: number) {
    return this.waitFor((m) => m.type === 'result' && m.id === id) as Promise<
      Extract<HostToFrame, { type: 'result' }>
    >;
  }

  /** Sends `ready` and waits until the host has processed it. */
  async ready(): Promise<void> {
    this.send({ type: 'ready' });
    this.send({ type: 'rpc', id: 0, method: 'unsubscribe', params: { event: 'none' } });
    await this.waitForResult(0);
  }
}

/** Lets queued port messages be delivered. */
export const flush = () => new Promise((r) => setTimeout(r, 30));
