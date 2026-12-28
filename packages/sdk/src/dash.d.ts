// The `dash` API available to pane code (TDD §6.5). This file is shipped to the editor as-is and
// loaded into Monaco for autocomplete (TC-RT-033), so it is a global script declaration: no
// imports or exports. The SDK implementation in src/runtime is checked against it.

/** Error codes a `dash` call can reject with (TDD §5.3). */
type DashErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_FAILED'
  | 'CSRF_REJECTED'
  | 'RATE_LIMITED'
  | 'QUOTA_EXCEEDED'
  | 'LIMIT_REACHED'
  | 'LAYOUT_CONFLICT'
  | 'DRAFT_CONFLICT'
  | 'LAYOUT_INVALID'
  | 'PANE_IN_USE'
  | 'SECRET_IN_USE'
  | 'INVITE_REQUIRED'
  | 'MAGIC_LINK_INVALID'
  | 'PROXY_URL_INVALID'
  | 'PROXY_HOST_NOT_ALLOWED'
  | 'PROXY_SECRET_UNKNOWN_SLOT'
  | 'PROXY_SECRET_NOT_BOUND'
  | 'PROXY_SECRET_HOST_MISMATCH'
  /** A secret in the address or the body without its owner's leave, or in two headers. */
  | 'PROXY_SECRET_PLACEMENT'
  | 'PROXY_BLOCKED_ADDRESS'
  | 'PROXY_DNS_FAILED'
  | 'PROXY_TIMEOUT'
  | 'PROXY_RESPONSE_TOO_LARGE'
  | 'PROXY_REQUEST_TOO_LARGE'
  | 'PROXY_UPSTREAM_ERROR'
  | 'EGRESS_UNAVAILABLE'
  | 'KMS_UNAVAILABLE'
  | 'BILLING_UNAVAILABLE'
  | 'ALREADY_SUBSCRIBED'
  | 'PLAN_CHANGE_UNAVAILABLE'
  | 'SERVICE_BUSY'
  /** A save refused because this key's saved value (or the key list) failed to load. */
  | 'STORAGE_NOT_LOADED'
  /** A Marketplace pane Dotpane removed: it makes no call until its owner keeps it. */
  | 'PANE_HELD'
  | 'INTERNAL';

/**
 * A failure of the Dotpane platform rather than of the upstream API: a validation error, a rate
 * limit, a blocked host, a timeout. Upstream HTTP errors (4xx/5xx) are not DashErrors; they
 * resolve with `ok: false`.
 */
interface DashError extends Error {
  readonly name: 'DashError';
  readonly code: DashErrorCode;
}

type DashMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';

/** What dash.alert sends (FR-19). Plain text only. */
interface DashAlert {
  /** One line, 1–80 characters. Also the email's subject. */
  title: string;
  /** Up to 300 characters; line breaks allowed. */
  body?: string;
  /** Groups repeats: an alert with the same key is sent at most once every 30 minutes. */
  key?: string;
}

interface DashAlertResult {
  /** false for a repeat of the same key within 30 minutes, or from the editor preview. */
  sent: boolean;
}

interface DashFetchInit {
  /** Default `GET`. */
  method?: DashMethod;
  /**
   * Use `{{secrets.NAME}}` to inject a bound secret server-side; the value never reaches the pane.
   * For HTTP Basic, `Basic {{basic:USER:PASSWORD}}` in a header joins two bound secrets.
   * For Google's private APIs, `Bearer {{google:SLOT:scope}}` in a header becomes an hour's token
   * made with the service account key file bound to SLOT. The scope is one of Dotpane's
   * read-only list (`webmasters.readonly`, `analytics.readonly`, `spreadsheets.readonly` and
   * others: see the Keys docs), and the host a googleapis.com one.
   */
  headers?: Record<string, string>;
  /**
   * Text or binary. The whole request must fit in 300 KB once encoded, so binary bodies are
   * limited to about 220 KB (they travel as base64). Larger bodies reject with
   * `PROXY_REQUEST_TOO_LARGE` before anything is sent. Each `{{secrets.NAME}}` in a text body
   * counts as 8 KB, whatever its value's length.
   */
  body?: string | ArrayBuffer | ArrayBufferView;
  /** Cache the response for this many seconds (0–3600). GET only. */
  cache?: number;
}

interface DashResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText: string;
  /** Lower-case header names. */
  readonly headers: Readonly<Record<string, string>>;
  readonly fromCache: boolean;
  text(): Promise<string>;
  /** Rejects with a SyntaxError if the body is not JSON. */
  json<T = unknown>(): Promise<T>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

interface DashSize {
  cols: number;
  rows: number;
  width: number;
  height: number;
  /**
   * True while the pane is shown in its extended view: the larger size the manifest names as
   * `size.extended`, opened by the user from the canvas. Absent at the pane's own size.
   */
  extended?: boolean | undefined;
}

interface DashStorage {
  /**
   * The saved value, or undefined when nothing is saved. A failed read rejects: it is not
   * "nothing saved". Until a later read of that key succeeds, `set` and `remove` on it reject
   * with `STORAGE_NOT_LOADED`, so a pane can't save over data it never saw (the same after a
   * failed `keys()`, for every key not read since).
   */
  get<T = unknown>(key: string): Promise<T | undefined>;
  /** `value` must survive JSON round-tripping. A failed save is also shown on the pane. */
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

interface Dash {
  /** The props set for this pane on the canvas. */
  readonly props: Readonly<Record<string, unknown>>;
  /** Called when props change. Returns an unsubscribe function. */
  onProps(cb: (props: Record<string, unknown>) => void): () => void;
  /** Make an HTTP request through the Dotpane proxy. */
  fetch(url: string, init?: DashFetchInit): Promise<DashResponse>;
  storage: DashStorage;
  /**
   * Run `fn` now and then every `seconds` (at least the platform minimum, 15 s by default).
   * Runs never overlap, pause while the pane is hidden, and catch up once when it is shown again.
   * Returns `stop()`.
   */
  refresh(seconds: number, fn: () => unknown): () => void;
  /** Called when the pane is resized. Returns an unsubscribe function. */
  onResize(cb: (size: DashSize) => void): () => void;
  /** Listen to events emitted by other panes on the same canvas. Returns an unsubscribe function. */
  on(event: string, cb: (payload: unknown) => void): () => void;
  /** Send an event (name ≤ 64 characters, JSON payload ≤ 16 KB) to the other panes on this canvas. */
  emit(event: string, payload?: unknown): void;
  /** Theme tokens, also available as CSS variables (`--dash-bg`, `--dash-text`, …). */
  readonly theme: Readonly<Record<string, string>>;
  /** Write to the editor console. */
  log(...args: unknown[]): void;
  /**
   * Ask Dotpane to open an https link in a new tab, from a click or key press in the pane. Dotpane
   * shows the user where it goes and opens it only if they choose Open. Resolves `true` if they
   * did, `false` if they cancelled. At most 10 a minute, one at a time.
   */
  openLink(url: string): Promise<boolean>;
  /**
   * Tell the user something needs their attention, like a value crossing a limit. Dotpane keeps
   * it under Alerts in Account and shows a browser notification if they allowed them. Dotpane sends
   * no email or message itself: to reach a phone or a team, call the user's own ntfy, Slack or
   * Discord with dash.fetch and their key. Sent only while the pane runs on a canvas (not
   * from the editor preview or a read-only link); at most 10 an hour per pane.
   */
  alert(alert: DashAlert): Promise<DashAlertResult>;
}

declare const dash: Dash;
