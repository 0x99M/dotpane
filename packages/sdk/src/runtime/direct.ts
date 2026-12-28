// Direct calls (SEC-27, OQ-95): a `dash.fetch` with no secret in it, to a host the frame was
// loaded for, goes straight from the user's browser, so a popular keyless API sees each user's
// own address instead of all of them from Dotpane's. The frame's CSP (`connect-src` = those
// hosts, set by usercontent from the frame URL) is what enforces the boundary; this module only
// decides when to try, and falls back to the proxy when the browser can't make the call (the API
// doesn't allow browser calls, a network error, too big an answer, or the user's address being
// rate limited). Anything with a `{{secrets.…}}`, `{{basic:…}}` or `{{google:…}}` placeholder
// always goes to the proxy.
import type { FetchParams, FetchResult } from '@dotpane/shared';

import { bytesToBase64 } from './bytes.ts';

const SECRET_PLACEHOLDER = /\{\{\s*(?:secrets\.|basic:|google:)/u;
const TIMEOUT_MS = 10_000;
/** The proxy's answer limit (PRD §5): a bigger direct answer is left to the proxy to refuse. */
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_CACHED = 50;

export interface DirectFetch {
  /** The hosts from the frame URL's `net` (the manifest's `network`). */
  hosts: readonly string[];
  /** The browser's own fetch, taken before any pane code ran. */
  fetch: typeof fetch;
  now: () => number;
}

/** The frame URL's `net`: the hosts usercontent allowed in this frame's `connect-src`. */
export function hostsFromSearch(search: string): string[] {
  const net = new URLSearchParams(search).get('net');
  return net === null || net === '' ? [] : net.split(',');
}

/** TDD §7, as @dotpane/net-guard: exact, or one leading "*." label matching one label. */
export function hostMatches(host: string, patterns: readonly string[]): boolean {
  const h = host.toLowerCase();
  return patterns.some((p) => {
    if (!p.startsWith('*.')) return h === p;
    const base = p.slice(2);
    if (!h.endsWith(`.${base}`)) return false;
    const label = h.slice(0, h.length - base.length - 1);
    return label.length > 0 && !label.includes('.');
  });
}

/** True when the request may go directly: a GET over https to an allowed host, with no secret. */
export function isDirect(params: FetchParams, hosts: readonly string[]): boolean {
  if (params.method !== 'GET' || params.body !== undefined || hosts.length === 0) return false;
  if (SECRET_PLACEHOLDER.test(params.url)) return false;
  if (params.headers.some(([n, v]) => SECRET_PLACEHOLDER.test(n) || SECRET_PLACEHOLDER.test(v)))
    return false;
  let url: URL;
  try {
    url = new URL(params.url);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '')
    return false;
  return hostMatches(url.hostname, hosts);
}

function decodeBody(bytes: Uint8Array): { body: string; bodyEncoding: 'text' | 'base64' } {
  try {
    return { body: new TextDecoder('utf-8', { fatal: true }).decode(bytes), bodyEncoding: 'text' };
  } catch {
    return { body: bytesToBase64(bytes), bodyEncoding: 'base64' };
  }
}

/** The pane's own short cache for direct calls (`cache` seconds, as the proxy's). */
export class DirectCache {
  readonly #entries = new Map<string, { result: FetchResult; until: number }>();
  get(key: string, now: number): FetchResult | undefined {
    const entry = this.#entries.get(key);
    if (entry === undefined) return undefined;
    if (entry.until > now) return entry.result;
    this.#entries.delete(key);
    return undefined;
  }
  set(key: string, result: FetchResult, until: number): void {
    if (this.#entries.size >= MAX_CACHED) {
      const oldest = this.#entries.keys().next().value;
      if (oldest !== undefined) this.#entries.delete(oldest);
    }
    this.#entries.set(key, { result, until });
  }
}

/**
 * The answer from calling directly, or undefined to use the proxy instead. Never throws: any
 * failure means "let the proxy try".
 */
export async function tryDirect(
  direct: DirectFetch,
  params: FetchParams,
  cache: DirectCache,
): Promise<FetchResult | undefined> {
  if (!isDirect(params, direct.hosts)) return undefined;
  const key = JSON.stringify([params.url, [...params.headers].sort()]);
  if (params.cache > 0) {
    const hit = cache.get(key, direct.now());
    if (hit !== undefined) return { ...hit, fromCache: true };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, TIMEOUT_MS);
  try {
    const res = await direct.fetch(params.url, {
      method: 'GET',
      headers: params.headers,
      credentials: 'omit',
      mode: 'cors',
      redirect: 'follow',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    // The user's own address being limited: the proxy may still have a shared answer.
    if (res.status === 429 || res.status < 100 || res.status > 599) return undefined;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > MAX_BYTES) return undefined;
    const result: FetchResult = {
      status: res.status,
      statusText: res.statusText,
      headers: [...res.headers.entries()],
      ...decodeBody(bytes),
      fromCache: false,
    };
    if (params.cache > 0 && res.status === 200)
      cache.set(key, result, direct.now() + params.cache * 1000);
    return result;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
