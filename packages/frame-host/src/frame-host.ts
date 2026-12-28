// FrameHost (TDD §3, §6): creates one pane iframe, owns its MessageChannel, and is the only way a
// pane reaches anything outside its frame. Every frame message is rate-limited, size-checked and
// schema-validated before any action (SEC-09); the proxy context comes from the mount options,
// never from the frame (TC-RT-011).
import {
  ALERTS,
  type AlertParams,
  type BootMessage,
  DEFAULT_LIMITS,
  type ErrorCode,
  ErrorCodeSchema,
  FRAME,
  type FetchParams,
  type FetchResult,
  type FrameRpcRequest,
  type FrameToHost,
  type FrameSize,
  type HostToFrame,
  type JsonValue,
  type Limits,
  type Pictures,
  type Theme,
  utf8ByteLength,
} from '@dotpane/shared';

import { type HostApi, HostApiError } from './api.ts';
import type { CanvasBus } from './bus.ts';
import { FixedWindow, SlidingWindow } from './validate/limits.ts';
import { checkFrameMessage, jsonSize, messageId, type RejectReason } from './validate/message.ts';
import { checkSnapshot } from './validate/png.ts';
import { watchVisibility } from './visibility.ts';

export type FrameContext =
  { type: 'instance'; instanceId: string } | { type: 'preview'; paneId: string };

export interface PaneCode {
  html: string;
  css: string;
  js: string;
}

export interface MountOptions {
  /** `{USERCONTENT_ORIGIN}/runtime/v1/{buildId}/frame.html` (see `runtimeFrameUrl`). */
  runtimeUrl: string;
  /** The pane name: the iframe's accessible title. */
  title: string;
  context: FrameContext;
  code: PaneCode;
  props: Record<string, JsonValue>;
  theme: Theme;
  size: FrameSize;
  /** From `GET /me`. The storage limits also bound the in-memory preview store. */
  limits: Pick<Limits, 'minRefreshSeconds'> &
    Partial<
      Pick<Limits, 'storageValueBytes' | 'storageKeysPerInstance' | 'storageBytesPerInstance'>
    >;
  api: HostApi;
  /** The canvas's bus; omitted in the editor preview (events go nowhere). */
  bus?: CanvasBus;
  /** 'editor': logs go to the `log` event. 'canvas': dropped unless `localStorage['dp:debug']`. */
  console: 'editor' | 'canvas';
  /** A read-only link with blurring on (FR-17.5): the frame blurs `[data-dash-private]`. */
  blurPrivate?: boolean;
  /**
   * On a board (OQ-96): zoom gestures over the pane come back as wheel events on the iframe, so
   * they reach the board's own zoom.
   */
  zoomGestures?: boolean;
  /** Whether the pointer is over the iframe; injected in tests (default `:hover`). */
  pointerOver?: (iframe: HTMLIFrameElement) => boolean;
  /** Injected in tests. */
  now?: () => number;
  /**
   * Whether the user just clicked or typed (SEC-24). A click inside the pane's frame activates
   * the page around it too, so this reads the app's own `navigator.userActivation`. Injected in
   * tests; a browser without the API is treated as activated (the app still asks first).
   */
  userActivation?: () => boolean;
  logger?: Pick<Console, 'warn' | 'debug'>;
}

export interface LogEntry {
  level: 'log' | 'warn' | 'error';
  args: JsonValue[];
}
export interface FetchEntry {
  method: string;
  /** As the pane wrote it: placeholders, never secret values. */
  url: string;
  durationMs: number;
  status?: number;
  fromCache?: boolean;
  code?: ErrorCode;
}

export interface FrameHostEvents {
  ready: [];
  log: [LogEntry];
  error: [{ message: string; stack?: string }];
  fetch: [FetchEntry];
  /** `refused`: the host refused too many of its messages (LR-56). */
  stopped: [{ reason: 'navigated' | 'refused' }];
  rejected: [{ reason: RejectReason }];
  /**
   * The pane asks to open a link (FR-06.5, SEC-24). The listener asks the user and calls
   * `decide` once with whether it was opened; the pane's dash.openLink resolves with that. With
   * no listener, the request is refused.
   */
  link: [{ url: string; host: string; decide: (opened: boolean) => void }];
  /**
   * LR-88: the pane's saved data didn't load (`not_loaded`), or a change wasn't saved
   * (`not_saved`, with why). The page shows it on the pane: a pane's own log is not shown on a
   * canvas.
   */
  storage: [{ problem: 'not_loaded' | 'not_saved'; code: ErrorCode }];
}

export type FrameState = 'idle' | 'loading' | 'booted' | 'ready' | 'stopped' | 'destroyed';

/** Why a pane gave no picture (FR-16.2): the app then draws it as a card with its name. */
export type SnapshotFailure = 'not_ready' | 'busy' | 'timeout' | 'refused' | 'invalid' | 'stopped';

export class SnapshotError extends Error {
  readonly reason: SnapshotFailure;
  constructor(reason: SnapshotFailure, detail?: string) {
    super(detail === undefined ? `no picture: ${reason}` : `no picture: ${reason} (${detail})`);
    this.name = 'SnapshotError';
    this.reason = reason;
  }
}

export interface SnapshotOptions {
  /** Device pixels per CSS pixel, 1 to FRAME.snapshotMaxScale. */
  scale: number;
  /** Blank and blur the pane's `data-dash-private` elements (FR-16.3). */
  hidePrivate: boolean;
}

interface PendingSnapshot {
  id: number;
  resolve: (image: Blob) => void;
  reject: (error: SnapshotError) => void;
  timer: ReturnType<typeof setTimeout>;
}

export const runtimeFrameUrl = (usercontentOrigin: string, buildId: string): string =>
  `${new URL(usercontentOrigin).origin}/runtime/v1/${encodeURIComponent(buildId)}/frame.html`;

/**
 * SEC-27: the frame URL for a pane whose manifest declares `network`: usercontent then lets the
 * frame connect directly to exactly those https hosts (for requests without a secret; the SDK
 * sends everything else through the proxy). Without hosts, the frame can't connect anywhere.
 *
 * SEC-32: `pictures` is what the api said about the pane. `declared` (someone else's code) asks
 * usercontent to keep pictures to those same hosts; `any` leaves them open to every https address.
 * There is no default: each place that mounts a frame has to say which.
 *
 * `above` is what may be above the frame: the app alone, or (OQ-147) the public site above the
 * app, for the wall window only.
 */
export function frameUrlFor(
  runtimeUrl: string,
  network: readonly string[],
  pictures: Pictures,
  above: 'app' | 'site' = 'app',
): string {
  if (network.length === 0 && pictures === 'any' && above === 'app') return runtimeUrl;
  const url = new URL(runtimeUrl);
  if (network.length > 0) url.searchParams.set('net', [...network].sort().join(','));
  if (pictures === 'declared') url.searchParams.set('pic', 'net');
  // OQ-147: the app's wall window is shown inside the public site, so its frames ask usercontent
  // to allow the site above the app. usercontent answers only a frame with no hosts and
  // `pic=net`, the public canvas's.
  if (above === 'site') url.searchParams.set('in', 'site');
  return url.href;
}

/** The sandbox token list, exactly (SEC-06). Never add to it. */
export const SANDBOX = 'allow-scripts';

const isErrorCode = (code: unknown): code is ErrorCode => ErrorCodeSchema.safeParse(code).success;

export class FrameHost {
  readonly #listeners = new Map<keyof FrameHostEvents, Set<(...args: never[]) => void>>();
  #state: FrameState = 'idle';
  #options: MountOptions | undefined;
  #iframe: HTMLIFrameElement | undefined;
  #port: MessagePort | undefined;
  #loads = 0;
  #manualVisible = true;
  #autoVisible = true;
  #sentVisible = true;
  #stopWatching: (() => void) | undefined;
  readonly #messages = new FixedWindow(FRAME.messagesPerSecond);
  readonly #logs = new FixedWindow(FRAME.logsPerSecond);
  readonly #fetchWindow = new SlidingWindow(FRAME.fetchPerMinute, 60_000);
  readonly #linkWindow = new SlidingWindow(FRAME.openLinkPerMinute, 60_000);
  readonly #refusals = new SlidingWindow(FRAME.refusalsPerMinute, 60_000);
  readonly #alertWindow = new SlidingWindow(ALERTS.perMinutePerFrame, 60_000);
  readonly #zoomWindow = new SlidingWindow(FRAME.zoomPerSecond, 1000);
  #linkPending = false;
  #inflight = 0;
  #storageInflight = 0;
  /** LR-88: calls waiting for a storage slot, in order. */
  readonly #storageQueue: (() => void)[] = [];
  /** LR-88: keys whose last read failed; saving over them is refused until one succeeds. */
  readonly #unread = new Set<string>();
  /** LR-88: the last keys() failed: only keys read since may be saved. */
  #keysUnread = false;
  readonly #readSince = new Set<string>();
  readonly #subscriptions = new Set<string>();
  readonly #previewStorage = new Map<string, string>();
  #snapshot: PendingSnapshot | undefined;
  #snapshotId = 0;

  get state(): FrameState {
    return this.#state;
  }

  get iframe(): HTMLIFrameElement | undefined {
    return this.#iframe;
  }

  on<E extends keyof FrameHostEvents>(
    event: E,
    listener: (...args: FrameHostEvents[E]) => void,
  ): () => void {
    let set = this.#listeners.get(event);
    if (set === undefined) {
      set = new Set();
      this.#listeners.set(event, set);
    }
    set.add(listener as (...args: never[]) => void);
    return () => {
      set.delete(listener as (...args: never[]) => void);
    };
  }

  #fire<E extends keyof FrameHostEvents>(event: E, ...args: FrameHostEvents[E]): void {
    for (const listener of [...(this.#listeners.get(event) ?? [])])
      (listener as (...a: FrameHostEvents[E]) => void)(...args);
  }

  mount(container: HTMLElement, options: MountOptions): HTMLIFrameElement {
    if (this.#state !== 'idle') throw new Error('FrameHost.mount can only be called once');
    const url = new URL(options.runtimeUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:')
      throw new Error('runtimeUrl must be an http(s) URL');
    this.#options = options;
    const doc = container.ownerDocument;
    const iframe = doc.createElement('iframe');
    // SEC-06 / TDD §6.1: exactly these attributes.
    iframe.setAttribute('sandbox', SANDBOX);
    iframe.setAttribute('allow', '');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.setAttribute('loading', 'lazy');
    iframe.setAttribute('title', options.title);
    iframe.setAttribute('src', url.href);
    iframe.addEventListener('load', () => {
      this.#onLoad();
    });
    this.#iframe = iframe;
    this.#state = 'loading';
    this.#autoVisible = !doc.hidden;
    this.#sentVisible = this.#visible();
    container.append(iframe);
    this.#stopWatching = watchVisibility(iframe, doc, (visible) => {
      this.#autoVisible = visible;
      this.#syncVisibility();
    });
    return iframe;
  }

  /** Sends `dp:init` on the first load only; any later load means the pane navigated (OQ-07). */
  #onLoad(): void {
    if (this.#state === 'destroyed' || this.#state === 'stopped') return;
    this.#loads++;
    if (this.#loads > 1) {
      this.#stop();
      return;
    }
    const options = this.#options;
    const target = this.#iframe?.contentWindow;
    if (options === undefined || target === null || target === undefined) return;
    const channel = new MessageChannel();
    this.#port = channel.port1;
    channel.port1.onmessage = (event: MessageEvent) => {
      this.#onMessage(event.data);
    };
    // Only the port and non-secret data go through window.postMessage (TDD §6.3 step 2).
    target.postMessage({ type: 'dp:init', protocol: FRAME.protocol }, '*', [channel.port2]);
    const boot: BootMessage = {
      type: 'boot',
      // The three files and nothing else: the frame refuses a message with a key it does not know
      // (SEC-09), and the object a caller holds may carry more than the code (a version's name).
      html: options.code.html,
      css: options.code.css,
      js: options.code.js,
      props: options.props,
      theme: options.theme,
      size: options.size,
      visible: this.#visible(),
      limits: { minRefreshSeconds: options.limits.minRefreshSeconds },
      ...(options.blurPrivate === true ? { blurPrivate: true } : {}),
      ...(options.zoomGestures === true ? { zoomGestures: true } : {}),
    };
    this.#sentVisible = boot.visible;
    this.#state = 'booted';
    this.#post(boot);
  }

  #stop(reason: 'navigated' | 'refused' = 'navigated'): void {
    if (this.#state === 'stopped' || this.#state === 'destroyed') return;
    this.#state = 'stopped';
    this.#teardown();
    this.#fire('stopped', { reason });
  }

  destroy(): void {
    if (this.#state === 'destroyed') return;
    this.#state = 'destroyed';
    this.#teardown();
  }

  #teardown(): void {
    this.#endSnapshot(this.#snapshot?.id, new SnapshotError('stopped'));
    this.#stopWatching?.();
    this.#stopWatching = undefined;
    this.#port?.close();
    this.#port = undefined;
    this.#options?.bus?.leave(this);
    this.#subscriptions.clear();
    this.#previewStorage.clear();
    for (const wake of this.#storageQueue.splice(0)) wake();
    this.#iframe?.remove();
  }

  // --- host → frame ---------------------------------------------------------------------------

  setProps(props: Record<string, JsonValue>): void {
    if (this.#options === undefined) return;
    this.#options.props = props;
    if (this.#booted()) this.#post({ type: 'props', props });
  }

  resize(size: FrameSize): void {
    if (this.#options === undefined) return;
    this.#options.size = size;
    if (this.#booted()) this.#post({ type: 'resize', size });
  }

  setTheme(theme: Theme): void {
    if (this.#options === undefined) return;
    this.#options.theme = theme;
    if (this.#booted()) this.#post({ type: 'theme', theme });
  }

  /** An extra visibility condition set by the page (e.g. a collapsed panel). */
  setVisibility(visible: boolean): void {
    this.#manualVisible = visible;
    this.#syncVisibility();
  }

  /** Delivers an event into this frame (from the canvas bus). */
  emit(event: string, payload?: JsonValue): void {
    if (this.#state !== 'ready') return;
    this.#post(
      payload === undefined ? { type: 'event', event } : { type: 'event', event, payload },
    );
  }

  /**
   * FR-16.2, OQ-100: asks the pane for a PNG of its viewport. One request per frame at a time;
   * only the reply to this request counts, within FRAME.snapshotTimeoutMs, and only an image/png
   * Blob of at most FRAME.snapshotMaxBytes whose header says at most FRAME.snapshotMaxSide pixels
   * a side (SEC-09: nothing from the frame is decoded before that). Rejects with SnapshotError.
   */
  snapshot(options: SnapshotOptions): Promise<Blob> {
    if (this.#state !== 'ready') return Promise.reject(new SnapshotError('not_ready'));
    if (this.#snapshot !== undefined) return Promise.reject(new SnapshotError('busy'));
    const scale = Math.min(FRAME.snapshotMaxScale, Math.max(1, Math.round(options.scale)));
    const id = ++this.#snapshotId;
    return new Promise<Blob>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#endSnapshot(id, new SnapshotError('timeout'));
      }, FRAME.snapshotTimeoutMs);
      this.#snapshot = { id, resolve, reject, timer };
      this.#post({ type: 'snapshot', id, scale, hidePrivate: options.hidePrivate });
    });
  }

  #endSnapshot(id: number | undefined, outcome: Blob | SnapshotError): void {
    const pending = this.#snapshot;
    if (pending === undefined || pending.id !== id) return;
    this.#snapshot = undefined;
    clearTimeout(pending.timer);
    if (outcome instanceof SnapshotError) pending.reject(outcome);
    else pending.resolve(outcome);
  }

  async #onSnapshot(id: number, image: Blob | undefined): Promise<void> {
    if (this.#snapshot?.id !== id) return; // late, or never asked for: ignored
    if (image === undefined) {
      this.#endSnapshot(id, new SnapshotError('refused'));
      return;
    }
    let problem: string | undefined;
    try {
      problem = await checkSnapshot(image);
    } catch {
      problem = 'unreadable';
    }
    this.#endSnapshot(id, problem === undefined ? image : new SnapshotError('invalid', problem));
  }

  #visible(): boolean {
    return this.#manualVisible && this.#autoVisible;
  }

  #syncVisibility(): void {
    const visible = this.#visible();
    if (!this.#booted() || visible === this.#sentVisible) return;
    this.#sentVisible = visible;
    this.#post({ type: 'visibility', visible });
  }

  #booted(): boolean {
    return this.#state === 'booted' || this.#state === 'ready';
  }

  /** Host → frame cap (OQ-18): an oversized reply becomes an error reply; anything else drops. */
  #post(message: HostToFrame): void {
    const port = this.#port;
    if (port === undefined) return;
    const size = jsonSize(message, FRAME.hostToFrameMaxBytes) ?? Infinity;
    if (size > FRAME.hostToFrameMaxBytes) {
      if (message.type === 'result')
        this.#replyError(message.id, 'PROXY_RESPONSE_TOO_LARGE', 'the response is too large');
      else this.#options?.logger?.warn('[frame-host] dropped an oversized message to a frame');
      return;
    }
    port.postMessage(message);
  }

  #reply(id: number, result?: JsonValue): void {
    this.#post(
      result === undefined
        ? { type: 'result', id, ok: true }
        : { type: 'result', id, ok: true, result },
    );
  }

  #replyError(id: number | undefined, code: ErrorCode, message: string): void {
    if (id !== undefined) this.#post({ type: 'result', id, ok: false, error: { code, message } });
  }

  // --- frame → host ---------------------------------------------------------------------------

  #now(): number {
    return this.#options?.now?.() ?? Date.now();
  }

  #reject(reason: RejectReason, id: number | undefined, code: ErrorCode, text: string): void {
    this.#options?.logger?.warn(`[frame-host] rejected a frame message: ${reason}`);
    this.#fire('rejected', { reason });
    this.#replyError(id, code, text);
    // LR-56: past this many refusals a minute the frame is stopped, as one that navigates is.
    if (!this.#refusals.take(this.#now())) this.#stop('refused');
  }

  #onMessage(data: unknown): void {
    if (!this.#booted()) return;
    // The flood limit comes first, before any work on the message (OQ-19).
    const take = this.#messages.take(this.#now());
    if (take !== 'ok') {
      if (take === 'drop-first')
        this.#reject('flood', messageId(data), 'RATE_LIMITED', 'too many messages');
      return;
    }
    const check = checkFrameMessage(data);
    if (!check.ok) {
      this.#reject(check.reason, check.id, check.code, 'invalid message');
      return;
    }
    const message = check.message;
    switch (message.type) {
      case 'ready':
        if (this.#state === 'booted') {
          this.#state = 'ready';
          this.#fire('ready');
        }
        return;
      case 'error':
        this.#fire(
          'error',
          message.stack === undefined
            ? { message: message.message }
            : { message: message.message, stack: message.stack },
        );
        return;
      case 'snapshot':
        void this.#onSnapshot(message.id, message.ok ? message.image : undefined);
        return;
      case 'zoom':
        this.#onZoom(message);
        return;
      case 'rpc':
        if (this.#state !== 'ready') {
          this.#reject('not_ready', message.id, 'VALIDATION_FAILED', 'the pane is not ready');
          return;
        }
        this.#rpc(message);
    }
  }

  /**
   * OQ-96: a zoom gesture the frame passed on, replayed as a Ctrl + wheel event on the iframe so
   * it bubbles to the board. Taken only when the app asked for it, at most FRAME.zoomPerSecond a
   * second, and only while the pointer is over this pane: a pane can't zoom the board by itself.
   */
  #onZoom(message: Extract<FrameToHost, { type: 'zoom' }>): void {
    const options = this.#options;
    const iframe = this.#iframe;
    if (options?.zoomGestures !== true || iframe === undefined) return;
    if (!this.#zoomWindow.take(this.#now())) return;
    const over = options.pointerOver ?? ((el: HTMLIFrameElement) => el.matches(':hover'));
    if (!over(iframe)) return;
    const rect = iframe.getBoundingClientRect();
    // The board may scale its panes: frame pixels to page pixels.
    const scale = iframe.offsetWidth > 0 ? rect.width / iframe.offsetWidth : 1;
    const Wheel = iframe.ownerDocument.defaultView?.WheelEvent ?? WheelEvent;
    iframe.dispatchEvent(
      new Wheel('wheel', {
        deltaY: message.deltaY,
        deltaMode: message.deltaMode,
        ctrlKey: true,
        clientX: rect.left + message.x * scale,
        clientY: rect.top + message.y * scale,
        bubbles: true,
        cancelable: true,
      }),
    );
  }

  #rpc(message: FrameRpcRequest): void {
    const { id } = message;
    switch (message.method) {
      case 'log':
        this.#log(message.params);
        return;
      case 'fetch':
        void this.#fetch(id, message.params);
        return;
      case 'storage.get':
      case 'storage.set':
      case 'storage.remove':
      case 'storage.keys':
        void this.#storage(message);
        return;
      case 'emit':
        this.#options?.bus?.publish(this, message.params.event, message.params.payload);
        this.#reply(id);
        return;
      case 'subscribe':
        if (
          !this.#subscriptions.has(message.params.event) &&
          this.#subscriptions.size >= FRAME.maxSubscriptions
        ) {
          this.#replyError(id, 'LIMIT_REACHED', 'too many subscriptions');
          return;
        }
        this.#subscriptions.add(message.params.event);
        this.#options?.bus?.subscribe(this, message.params.event);
        this.#reply(id);
        return;
      case 'unsubscribe':
        this.#subscriptions.delete(message.params.event);
        this.#options?.bus?.unsubscribe(this, message.params.event);
        this.#reply(id);
        return;
      case 'openLink':
        this.#openLink(id, message.params.url);
        return;
      case 'alert':
        void this.#alert(id, message.params);
        return;
    }
  }

  /**
   * FR-19: dash.alert. From the editor preview it is only written to the console; where the app
   * sends none (a read-only link) it is refused; otherwise the app sends it, at most
   * ALERTS.perMinutePerFrame a minute from this frame (the api has its own limits).
   */
  async #alert(id: number, params: AlertParams): Promise<void> {
    const options = this.#options;
    if (options === undefined) return;
    if (options.context.type === 'preview') {
      this.#log({ level: 'log', args: [`dash.alert, not sent from the preview: ${params.title}`] });
      this.#reply(id, { sent: false });
      return;
    }
    const api = options.api;
    if (api.alert === undefined) {
      this.#replyError(id, 'FORBIDDEN', 'alerts aren’t sent from here');
      return;
    }
    if (!this.#alertWindow.take(this.#now())) {
      this.#replyError(id, 'RATE_LIMITED', 'too many alerts per minute');
      return;
    }
    try {
      const result = await api.alert(options.context.instanceId, params);
      if (this.#state === 'ready') this.#reply(id, { sent: result.sent });
    } catch (e) {
      const code = e instanceof HostApiError && isErrorCode(e.code) ? e.code : 'INTERNAL';
      const text = e instanceof HostApiError ? e.message.slice(0, 500) : 'the alert failed';
      if (this.#state === 'ready') this.#replyError(id, code, text);
    }
  }

  /**
   * SEC-24: a pane can't open a window or leave the canvas (SEC-06); it can only ask. The app
   * opens a link after the user clicked in the pane, one request at a time, at most
   * FRAME.openLinkPerMinute a minute, and only through its own dialog (the `link` listener).
   */
  #openLink(id: number, url: string): void {
    if ((this.#listeners.get('link')?.size ?? 0) === 0) {
      this.#replyError(id, 'FORBIDDEN', 'links can’t be opened here');
      return;
    }
    // LR-58: every request counts against the minute's budget, refused ones too, so a pane that
    // keeps asking can't wait for a click on the page to slip a dialog in.
    if (!this.#linkWindow.take(this.#now())) {
      this.#replyError(id, 'RATE_LIMITED', 'too many links per minute');
      return;
    }
    if (!this.#userActivated()) {
      this.#replyError(id, 'FORBIDDEN', 'a link opens only from a click or a key press');
      return;
    }
    if (this.#linkPending) {
      this.#replyError(id, 'RATE_LIMITED', 'another link is waiting for an answer');
      return;
    }
    this.#linkPending = true;
    let decided = false;
    const decide = (opened: boolean) => {
      if (decided) return;
      decided = true;
      this.#linkPending = false;
      if (this.#state === 'ready') this.#reply(id, { opened });
    };
    // LR-58: the address as the browser will open it, so the host shown is the host reached
    // (`https:github.com/x` opens https://github.com/x).
    const normal = new URL(url);
    this.#fire('link', { url: normal.href, host: normal.host, decide });
  }

  #userActivated(): boolean {
    const injected = this.#options?.userActivation;
    if (injected !== undefined) return injected();
    // Older browsers have no userActivation: typed as optional on purpose.
    const nav: { userActivation?: { isActive: boolean } } | undefined =
      this.#iframe?.ownerDocument.defaultView?.navigator;
    return nav?.userActivation?.isActive ?? true;
  }

  #log(entry: LogEntry): void {
    const take = this.#logs.take(this.#now());
    if (take !== 'ok') {
      if (take === 'drop-first') this.#reject('log_flood', undefined, 'RATE_LIMITED', '');
      return;
    }
    const options = this.#options;
    if (options === undefined) return;
    if (options.console === 'editor') {
      this.#fire('log', entry);
      return;
    }
    // OQ-20: on the canvas, only with localStorage['dp:debug'] === '1' on the app origin.
    let debug: boolean;
    try {
      debug = this.#iframe?.ownerDocument.defaultView?.localStorage.getItem('dp:debug') === '1';
    } catch {
      debug = false;
    }
    if (debug) options.logger?.debug(`[pane ${options.title}]`, ...entry.args);
  }

  async #fetch(id: number, params: FetchParams): Promise<void> {
    const options = this.#options;
    if (options === undefined) return;
    // In-flight first, then the per-minute budget, so refused calls don't use it up (OQ-67).
    if (this.#inflight >= FRAME.fetchInflight) {
      this.#replyError(id, 'RATE_LIMITED', 'too many requests in flight');
      return;
    }
    if (!this.#fetchWindow.take(this.#now())) {
      this.#replyError(id, 'RATE_LIMITED', 'too many requests per minute');
      return;
    }
    this.#inflight++;
    const started = this.#now();
    const context =
      options.context.type === 'instance'
        ? { type: 'instance' as const, instanceId: options.context.instanceId }
        : { type: 'preview' as const, paneId: options.context.paneId };
    const entry = (extra: Partial<FetchEntry>): FetchEntry => ({
      method: params.method,
      url: params.url,
      durationMs: Math.max(0, this.#now() - started),
      ...extra,
    });
    try {
      const response = await options.api.proxy({
        context,
        request: {
          method: params.method,
          url: params.url,
          headers: params.headers,
          body: params.body ?? null,
          bodyEncoding: params.bodyEncoding,
          cache: params.cache,
        },
      });
      const result: FetchResult = {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
        body: response.body,
        bodyEncoding: response.bodyEncoding,
        fromCache: response.fromCache,
      };
      if (this.#state !== 'ready') return;
      this.#fire('fetch', entry({ status: result.status, fromCache: result.fromCache }));
      this.#reply(id, result);
    } catch (e) {
      const code = e instanceof HostApiError && isErrorCode(e.code) ? e.code : 'INTERNAL';
      const text = e instanceof HostApiError ? e.message.slice(0, 500) : 'the request failed';
      if (this.#state !== 'ready') return;
      this.#fire('fetch', entry({ code }));
      this.#replyError(id, code, text);
    } finally {
      this.#inflight--;
    }
  }

  /** The same limits the storage API applies (FR-09.2), so preview behaves like the canvas. */
  #previewSet(key: string, value: JsonValue): ErrorCode | undefined {
    const limits = { ...DEFAULT_LIMITS, ...this.#options?.limits };
    const store = this.#previewStorage;
    const raw = JSON.stringify(value);
    if (utf8ByteLength(raw) > limits.storageValueBytes) return 'VALIDATION_FAILED';
    if (!store.has(key) && store.size >= limits.storageKeysPerInstance) return 'LIMIT_REACHED';
    let total = utf8ByteLength(raw);
    for (const [k, v] of store) if (k !== key) total += utf8ByteLength(v);
    if (total > limits.storageBytesPerInstance) return 'LIMIT_REACHED';
    store.set(key, raw);
    return undefined;
  }

  async #storage(
    message: Extract<
      FrameRpcRequest,
      { method: 'storage.get' | 'storage.set' | 'storage.remove' | 'storage.keys' }
    >,
  ): Promise<void> {
    const options = this.#options;
    if (options === undefined) return;
    const { id } = message;
    try {
      let result: JsonValue | undefined;
      if (options.context.type === 'preview') {
        // FR-09.1: preview storage lives in memory and is discarded with the frame.
        const store = this.#previewStorage;
        if (message.method === 'storage.get') {
          const raw = store.get(message.params.key);
          result = raw === undefined ? undefined : (JSON.parse(raw) as JsonValue);
        } else if (message.method === 'storage.set') {
          const problem = this.#previewSet(message.params.key, message.params.value);
          if (problem !== undefined) {
            this.#replyError(id, problem, 'the value does not fit in pane storage');
            return;
          }
        } else if (message.method === 'storage.remove') store.delete(message.params.key);
        else result = [...store.keys()];
      } else {
        // LR-88: a write over data the pane never managed to read is refused, so a failed read
        // taken for "nothing saved yet" can't overwrite what is there.
        if (
          (message.method === 'storage.set' || message.method === 'storage.remove') &&
          !this.#mayWrite(message.params.key)
        ) {
          this.#replyError(
            id,
            'STORAGE_NOT_LOADED',
            "the pane's saved data did not load, so nothing is saved over it; reload the pane",
          );
          this.#fire('storage', { problem: 'not_saved', code: 'STORAGE_NOT_LOADED' });
          return;
        }
        // A cap on calls in flight, so one pane can't crowd the others' api calls off the
        // connection (SEC-09, OQ-74; the api applies the per-user limits, SEC-19). LR-88: calls
        // over it wait their turn (a pane reading twelve months at once), up to a bound.
        if (!(await this.#storageSlot())) {
          this.#replyError(id, 'RATE_LIMITED', 'too many storage calls waiting');
          return;
        }
        try {
          if (this.#state === 'stopped' || this.#state === 'destroyed') return;
          const { instanceId } = options.context;
          const storage = options.api.storage;
          if (message.method === 'storage.get') {
            result = await storage.get(instanceId, message.params.key);
            this.#unread.delete(message.params.key);
            this.#readSince.add(message.params.key);
          } else if (message.method === 'storage.set')
            await storage.set(instanceId, message.params.key, message.params.value);
          else if (message.method === 'storage.remove')
            await storage.remove(instanceId, message.params.key);
          else {
            result = await storage.keys(instanceId);
            this.#keysUnread = false;
            this.#readSince.clear();
          }
        } finally {
          this.#releaseStorageSlot();
        }
      }
      if (this.#state === 'ready') this.#reply(id, result);
    } catch (e) {
      const code = e instanceof HostApiError && isErrorCode(e.code) ? e.code : 'INTERNAL';
      this.#storageFailed(message, code);
      if (this.#state === 'ready')
        this.#replyError(
          id,
          code,
          e instanceof HostApiError ? e.message.slice(0, 500) : 'storage failed',
        );
    }
  }

  #mayWrite(key: string): boolean {
    if (this.#unread.has(key)) return false;
    return !this.#keysUnread || this.#readSince.has(key);
  }

  /** LR-88: remembers what failed to load, and tells the page. */
  #storageFailed(
    message: Extract<
      FrameRpcRequest,
      { method: 'storage.get' | 'storage.set' | 'storage.remove' | 'storage.keys' }
    >,
    code: ErrorCode,
  ): void {
    if (message.method === 'storage.get') {
      this.#unread.add(message.params.key);
      // Bounded: past this many failed keys, every write waits for a read (as after keys()).
      if (this.#unread.size > FRAME.storageQueued) {
        this.#unread.clear();
        this.#keysUnread = true;
        this.#readSince.clear();
      }
    } else if (message.method === 'storage.keys') {
      this.#keysUnread = true;
      this.#readSince.clear();
    }
    if (this.#state === 'stopped' || this.#state === 'destroyed') return;
    const reading = message.method === 'storage.get' || message.method === 'storage.keys';
    this.#fire('storage', { problem: reading ? 'not_loaded' : 'not_saved', code });
  }

  async #storageSlot(): Promise<boolean> {
    if (this.#storageInflight < FRAME.storageInflight) {
      this.#storageInflight++;
      return true;
    }
    if (this.#storageQueue.length >= FRAME.storageQueued) return false;
    // The slot is handed over by #releaseStorageSlot, so the count stays the same.
    await new Promise<void>((wake) => this.#storageQueue.push(wake));
    return true;
  }

  #releaseStorageSlot(): void {
    const next = this.#storageQueue.shift();
    if (next === undefined) this.#storageInflight--;
    else next();
  }
}
