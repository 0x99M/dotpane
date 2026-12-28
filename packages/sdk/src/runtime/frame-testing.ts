// Test helper: a fresh happy-dom window per test, playing the pane frame, with a parent object
// and a MessageChannel standing in for the host. Unit and security tests only.
import type { FrameToHost, HostToFrame } from '@dotpane/shared';
import { Window as HappyWindow } from 'happy-dom';

import { FRAME_HTML } from '../frame-html.ts';
import { installRuntime } from './runtime.ts';

export type FrameWindow = Window & typeof globalThis;

export const BOOT = {
  type: 'boot',
  html: '<p id="hello">hello</p>',
  css: 'p { color: red; }',
  js: '',
  props: { a: 1 },
  theme: { '--dash-bg': '#fff', '--dash-text': '#111' },
  size: { cols: 4, rows: 3, width: 300, height: 200 },
  visible: true,
  limits: { minRefreshSeconds: 15 },
} as const satisfies HostToFrame;

export class Frame {
  readonly win: FrameWindow;
  readonly parent = { name: 'parent' };
  readonly received: FrameToHost[] = [];
  readonly #ports: MessagePort[] = [];
  #waiters: (() => void)[] = [];

  /**
   * `search` is the frame URL's query (`?pic=net` for a pane someone else wrote, LR-13). The frame
   * sits in the app's top window, as on a canvas, unless `nested` puts it in another frame, or
   * `underSite` puts the app's page itself inside another page (the wall window, OQ-147).
   */
  constructor(
    options: {
      search?: string;
      nested?: boolean;
      underSite?: boolean;
      before?: (win: FrameWindow) => void;
    } = {},
  ) {
    const happy = new HappyWindow({
      url: `https://uc.test/runtime/v1/b/frame.html${options.search ?? ''}`,
      settings: {
        enableJavaScriptEvaluation: true,
        suppressInsecureJavaScriptEnvironmentWarning: true,
      },
    });
    happy.document.write(FRAME_HTML.replace('<script src="sdk.js"></script>', ''));
    this.win = happy as unknown as FrameWindow;
    Object.defineProperty(this.win, 'parent', { value: this.parent, configurable: true });
    let top: object = options.nested === true ? { name: 'app' } : this.parent;
    if (options.underSite === true) {
      // The site is the top page and the app's page is the one page under it. This frame's
      // parent is that page, or, for a pane's own child (`nested`), the pane's frame under it.
      top = { name: 'site' };
      const app = { name: 'app', parent: top };
      Object.assign(this.parent, { parent: options.nested === true ? app : top });
    }
    Object.defineProperty(this.win, 'top', { value: top, configurable: true });
    options.before?.(this.win);
    installRuntime(this.win);
  }

  /** Dispatches a window `message` event as the browser would for a postMessage. */
  post(data: unknown, source: unknown = this.parent, ports: MessagePort[] = []): void {
    const MessageEventCtor = this.win.MessageEvent;
    this.win.dispatchEvent(
      new MessageEventCtor('message', { data, source: source as MessageEventSource, ports }),
    );
  }

  /** A host-side port: everything the frame sends on it lands in `received`. */
  channel(): MessagePort {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (event: MessageEvent) => {
      this.received.push(event.data as FrameToHost);
      for (const w of this.#waiters.splice(0)) w();
    };
    this.#ports.push(port1, port2);
    return Object.assign(port2, { host: port1 });
  }

  /** Resolves when a received message satisfies `predicate`. */
  async waitFor(predicate: (m: FrameToHost) => boolean, ms = 2000): Promise<FrameToHost> {
    const deadline = Date.now() + ms;
    for (;;) {
      const found = this.received.find(predicate);
      if (found !== undefined) return found;
      if (Date.now() > deadline) throw new Error('timed out waiting for a frame message');
      await new Promise<void>((resolve) => {
        this.#waiters.push(resolve);
        setTimeout(resolve, 20);
      });
    }
  }

  /** Init + boot on a fresh channel; resolves when the frame says `ready`. */
  async boot(boot: HostToFrame = BOOT): Promise<MessagePort> {
    const port = this.channel();
    this.post({ type: 'dp:init', protocol: 1 }, this.parent, [port]);
    const host = (port as MessagePort & { host: MessagePort }).host;
    host.postMessage(boot);
    await this.waitFor((m) => m.type === 'ready');
    return host;
  }

  async close(): Promise<void> {
    for (const p of this.#ports) p.close();
    await (this.win as unknown as HappyWindow).happyDOM.close();
  }
}

export const settle = () => new Promise((r) => setTimeout(r, 30));
