// window.dash (TDD §6.5). Arguments are normalised and checked here so that mistakes reject with
// a DashError before anything is sent; the host validates everything again (SEC-09).
import { ALERTS, FRAME, isStorageKey, PROXY } from '@dotpane/shared/constants';
import type { FetchParams } from '@dotpane/shared';

import { bytesToBase64, utf8Length } from './bytes.ts';
import { DirectCache, type DirectFetch, tryDirect } from './direct.ts';
import { dashError, isErrorLike } from './errors.ts';
import { parseFetchResult } from './protocol.ts';
import { RefreshScheduler } from './refresh.ts';
import { createResponse } from './response.ts';
import type { RpcClient } from './rpc.ts';

export interface DashState {
  props: Record<string, unknown>;
  theme: Record<string, string>;
  size: DashSize;
  visible: boolean;
  minRefreshSeconds: number;
}

export interface DashController {
  readonly dash: Dash;
  setProps(props: Record<string, unknown>): void;
  setSize(size: DashSize): void;
  setTheme(theme: Record<string, string>): void;
  setVisible(visible: boolean): void;
  deliver(event: string, payload: unknown): void;
}

/** The same rule as LinkUrlSchema in @dotpane/shared, without zod in the frame (SEC-24). */
function isLink(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > FRAME.linkMaxLength) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname !== '' &&
      parsed.username === '' &&
      parsed.password === ''
    );
  } catch {
    return false;
  }
}

/** FR-19: what dash.alert accepts, checked here for a clear error (the host checks again). */
function alertParams(alert: unknown): { title: string; body?: string; key?: string } | string {
  if (typeof alert !== 'object' || alert === null) return 'alert must be { title, body?, key? }';
  const { title, body, key, ...rest } = alert as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return 'alert takes only title, body and key';
  if (typeof title !== 'string' || title.trim() === '' || title.length > ALERTS.titleMaxLength)
    return `title must be 1–${String(ALERTS.titleMaxLength)} characters`;
  if (body !== undefined && (typeof body !== 'string' || body.length > ALERTS.bodyMaxLength))
    return `body must be at most ${String(ALERTS.bodyMaxLength)} characters`;
  if (
    key !== undefined &&
    (typeof key !== 'string' || key === '' || key.length > ALERTS.keyMaxLength)
  )
    return `key must be 1–${String(ALERTS.keyMaxLength)} characters`;
  return {
    title: title.trim(),
    ...(body === undefined ? {} : { body: body.trim() }),
    ...(key === undefined ? {} : { key }),
  };
}

const fail = (message: string): Promise<never> =>
  Promise.reject(dashError('VALIDATION_FAILED', message));

/** JSON round trip; undefined when `value` has no JSON form (undefined, functions, cycles, BigInt). */
function toJson(value: unknown): unknown {
  try {
    const text = JSON.stringify(value) as string | undefined;
    return text === undefined ? undefined : (JSON.parse(text) as unknown);
  } catch {
    return undefined;
  }
}

function logValue(arg: unknown): unknown {
  if (arg === undefined) return 'undefined';
  if (isErrorLike(arg)) return `${arg.name}: ${arg.message}`;
  if (typeof arg === 'bigint' || typeof arg === 'symbol' || typeof arg === 'function')
    return String(arg);
  return toJson(arg) ?? Object.prototype.toString.call(arg);
}

const isKey = (key: unknown): key is string => isStorageKey(key);
const isEventName = (event: unknown): event is string =>
  typeof event === 'string' && event.length >= 1 && event.length <= FRAME.eventNameMaxLength;

/** `init` comes from pane code, so nothing about its shape is trusted. */
function fetchParams(url: unknown, rawInit: unknown): FetchParams | string {
  if (typeof url !== 'string' || url === '') return 'url must be a non-empty string';
  if (rawInit !== undefined && (typeof rawInit !== 'object' || rawInit === null))
    return 'init must be an object';
  const init = rawInit as { [K in keyof DashFetchInit]?: unknown } | undefined;
  const rawMethod = init?.method ?? 'GET';
  if (typeof rawMethod !== 'string') return 'method must be a string';
  const method = rawMethod.toUpperCase();
  if (!(PROXY.methods as readonly string[]).includes(method))
    return `method must be one of ${PROXY.methods.join(', ')}`;
  const headers: [string, string][] = [];
  if (init?.headers !== undefined) {
    if (typeof init.headers !== 'object' || init.headers === null)
      return 'headers must be an object';
    for (const [name, value] of Object.entries(init.headers)) {
      if (typeof value !== 'string') return `header ${name} must be a string`;
      headers.push([name, value]);
    }
  }
  const params: FetchParams = {
    url,
    method: method as FetchParams['method'],
    headers,
    bodyEncoding: 'text',
    cache: 0,
  };
  const body = init?.body;
  if (typeof body === 'string') params.body = body;
  else if (body instanceof ArrayBuffer) {
    params.body = bytesToBase64(new Uint8Array(body));
    params.bodyEncoding = 'base64';
  } else if (ArrayBuffer.isView(body)) {
    params.body = bytesToBase64(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
    params.bodyEncoding = 'base64';
  } else if (body !== undefined) return 'body must be a string or binary data';
  const cache = init?.cache ?? 0;
  if (
    typeof cache !== 'number' ||
    !Number.isInteger(cache) ||
    cache < 0 ||
    cache > PROXY.maxCacheSeconds
  )
    return `cache must be an integer from 0 to ${String(PROXY.maxCacheSeconds)}`;
  if (cache > 0 && method !== 'GET') return 'cache is only allowed with GET';
  params.cache = cache;
  return params;
}

export interface Reporters {
  /** Uncaught pane errors: shown in the host's error overlay (FR-06.4). */
  report: (error: unknown) => void;
  /** Failures nobody awaits (emit, subscribe): the frame's own console. */
  warn: (error: unknown) => void;
}

export function createDash(
  state: DashState,
  rpc: RpcClient,
  { report, warn }: Reporters,
  /** Calls without a secret to the frame's hosts go directly (SEC-27); none: all via the proxy. */
  direct?: DirectFetch,
): DashController {
  const directCache = new DirectCache();
  const propsListeners = new Set<(props: Record<string, unknown>) => void>();
  const resizeListeners = new Set<(size: DashSize) => void>();
  const eventListeners = new Map<string, Set<(payload: unknown) => void>>();
  const scheduler = new RefreshScheduler({
    minSeconds: state.minRefreshSeconds,
    isVisible: () => state.visible,
    report,
  });

  const call = <T>(listeners: Iterable<(value: T) => void>, value: T) => {
    for (const listener of [...listeners]) {
      try {
        listener(value);
      } catch (e) {
        report(e);
      }
    }
  };
  const listen = <T>(set: Set<T>, cb: T): (() => void) => {
    if (typeof cb !== 'function')
      throw dashError('VALIDATION_FAILED', 'callback must be a function');
    set.add(cb);
    return () => {
      set.delete(cb);
    };
  };

  const dash: Dash = Object.freeze({
    get props() {
      return state.props;
    },
    get theme() {
      return state.theme;
    },
    onProps: (cb: (props: Record<string, unknown>) => void) => listen(propsListeners, cb),
    onResize: (cb: (size: DashSize) => void) => listen(resizeListeners, cb),

    async openLink(url: string): Promise<boolean> {
      // SEC-24: the host checks again; this only gives the pane a clear error early.
      if (!isLink(url)) return fail('url must be an https link with a host and no credentials');
      const result = (await rpc.call('openLink', { url })) as { opened?: unknown } | undefined;
      return result?.opened === true;
    },

    async alert(alert: DashAlert): Promise<DashAlertResult> {
      const params = alertParams(alert);
      if (typeof params === 'string') return fail(params);
      const result = (await rpc.call('alert', params)) as Partial<DashAlertResult> | undefined;
      return { sent: result?.sent === true };
    },

    async fetch(url: string, init?: DashFetchInit): Promise<DashResponse> {
      const params = fetchParams(url, init);
      if (typeof params === 'string') return fail(params);
      if (direct !== undefined) {
        const answer = await tryDirect(direct, params, directCache);
        if (answer !== undefined) return createResponse(answer);
      }
      const result = parseFetchResult(await rpc.call('fetch', params));
      if (result === undefined) throw dashError('INTERNAL', 'malformed response from the host');
      return createResponse(result);
    },

    storage: Object.freeze({
      async get<T>(key: string): Promise<T | undefined> {
        if (!isKey(key)) return fail('invalid storage key');
        return (await rpc.call('storage.get', { key })) as T | undefined;
      },
      async set(key: string, value: unknown): Promise<void> {
        if (!isKey(key)) return fail('invalid storage key');
        const json = toJson(value);
        if (json === undefined) return fail('value must be JSON-serialisable');
        await rpc.call('storage.set', { key, value: json as never });
      },
      async remove(key: string): Promise<void> {
        if (!isKey(key)) return fail('invalid storage key');
        await rpc.call('storage.remove', { key });
      },
      async keys(): Promise<string[]> {
        const keys = await rpc.call('storage.keys', {});
        return Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string') : [];
      },
    }),

    refresh(seconds: number, fn: () => unknown): () => void {
      if (typeof fn !== 'function')
        throw dashError('VALIDATION_FAILED', 'refresh needs a function');
      return scheduler.add(typeof seconds === 'number' ? seconds : Number.NaN, fn);
    },

    on(event: string, cb: (payload: unknown) => void): () => void {
      if (!isEventName(event)) throw dashError('VALIDATION_FAILED', 'invalid event name');
      let set = eventListeners.get(event);
      if (set === undefined) {
        set = new Set();
        eventListeners.set(event, set);
        rpc.call('subscribe', { event }).catch(warn);
      }
      const remove = listen(set, cb);
      return () => {
        remove();
        if (set.size === 0 && eventListeners.get(event) === set) {
          eventListeners.delete(event);
          rpc.call('unsubscribe', { event }).catch(warn);
        }
      };
    },

    emit(event: string, payload?: unknown): void {
      if (!isEventName(event)) throw dashError('VALIDATION_FAILED', 'invalid event name');
      const json = payload === undefined ? undefined : toJson(payload);
      if (payload !== undefined && json === undefined)
        throw dashError('VALIDATION_FAILED', 'payload must be JSON-serialisable');
      if (json !== undefined && utf8Length(JSON.stringify(json)) > FRAME.emitPayloadMaxBytes)
        throw dashError('VALIDATION_FAILED', 'payload is larger than 16 KB');
      const params = json === undefined ? { event } : { event, payload: json as never };
      rpc.call('emit', params).catch(warn);
    },

    log(...args: unknown[]): void {
      let values = args.map(logValue);
      const text = JSON.stringify(values);
      // Leave room for the envelope; the host rejects logs over FRAME.logMaxBytes.
      if (utf8Length(text) > FRAME.logMaxBytes - 512)
        values = [`${text.slice(0, FRAME.logMaxBytes / 4)}… (truncated)`];
      rpc.notify('log', { level: 'log', args: values as never });
    },
  });

  return {
    dash,
    setProps(props) {
      state.props = Object.freeze({ ...props });
      call(propsListeners, state.props);
    },
    setSize(size) {
      state.size = size;
      call(resizeListeners, { ...size });
    },
    setTheme(theme) {
      state.theme = Object.freeze({ ...theme });
    },
    setVisible(visible) {
      if (state.visible === visible) return;
      state.visible = visible;
      scheduler.visibilityChanged(visible);
    },
    deliver(event, payload) {
      const set = eventListeners.get(event);
      if (set !== undefined) call(set, payload);
    },
  };
}
