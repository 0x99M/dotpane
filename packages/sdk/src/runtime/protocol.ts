// The SDK's side of the frame protocol (TDD §6.4). The SDK has no dependencies (TDD §3), so it
// can't bundle zod: host messages are checked here by hand against the same rules as
// `HostToFrameSchema` (TC-RT-001 runs both validators over the same generated messages), and
// outgoing messages are built only by `encode*` below.
import { FRAME } from '@dotpane/shared/constants';
import type { FetchResult, FrameToHost, HostToFrame } from '@dotpane/shared';

type Obj = Record<string, unknown>;

const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Every key of `v` is in `required` or `optional`, and every required key is present. */
function hasKeys(v: Obj, required: readonly string[], optional: readonly string[] = []): boolean {
  for (const key of required) if (!(key in v)) return false;
  for (const key of Object.keys(v))
    if (!required.includes(key) && !optional.includes(key)) return false;
  return true;
}

const isInt = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER): v is number =>
  Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** JSON-compatible: what `z.json()` accepts. */
export function isJson(v: unknown): boolean {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(isJson);
  if (isObject(v)) return Object.values(v).every(isJson);
  return false;
}

const isJsonRecord = (v: unknown): v is Record<string, unknown> => isObject(v) && isJson(v);

const THEME_KEY = /^--dash-[a-z-]+$/;
const isTheme = (v: unknown): v is Record<string, string> =>
  isObject(v) &&
  Object.entries(v).every(
    ([k, x]) => THEME_KEY.test(k) && typeof x === 'string' && x.length <= 200,
  );

const isSize = (v: unknown): boolean =>
  isObject(v) &&
  hasKeys(v, ['cols', 'rows', 'width', 'height'], ['extended']) &&
  (v['extended'] === undefined || typeof v['extended'] === 'boolean') &&
  isInt(v['cols'], 1) &&
  isInt(v['rows'], 1) &&
  isFiniteNumber(v['width']) &&
  v['width'] >= 0 &&
  isFiniteNumber(v['height']) &&
  v['height'] >= 0;

const isEventName = (v: unknown): v is string =>
  typeof v === 'string' && v.length >= 1 && v.length <= FRAME.eventNameMaxLength;

export const ERROR_CODES: readonly DashErrorCode[] = [
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION_FAILED',
  'CSRF_REJECTED',
  'RATE_LIMITED',
  'QUOTA_EXCEEDED',
  'LIMIT_REACHED',
  'LAYOUT_CONFLICT',
  'DRAFT_CONFLICT',
  'LAYOUT_INVALID',
  'PANE_IN_USE',
  'SECRET_IN_USE',
  'INVITE_REQUIRED',
  'MAGIC_LINK_INVALID',
  'PROXY_URL_INVALID',
  'PROXY_HOST_NOT_ALLOWED',
  'PROXY_SECRET_UNKNOWN_SLOT',
  'PROXY_SECRET_NOT_BOUND',
  'PROXY_SECRET_HOST_MISMATCH',
  'PROXY_SECRET_PLACEMENT',
  'PROXY_BLOCKED_ADDRESS',
  'PROXY_DNS_FAILED',
  'PROXY_TIMEOUT',
  'PROXY_RESPONSE_TOO_LARGE',
  'PROXY_REQUEST_TOO_LARGE',
  'PROXY_UPSTREAM_ERROR',
  'EGRESS_UNAVAILABLE',
  'KMS_UNAVAILABLE',
  'BILLING_UNAVAILABLE',
  'ALREADY_SUBSCRIBED',
  'PLAN_CHANGE_UNAVAILABLE',
  'SERVICE_BUSY',
  'STORAGE_NOT_LOADED',
  'PANE_HELD',
  'INTERNAL',
];
const isErrorCode = (v: unknown): v is DashErrorCode =>
  typeof v === 'string' && (ERROR_CODES as readonly string[]).includes(v);

function isResult(v: Obj): boolean {
  if (!isInt(v['id'], 0)) return false;
  if (v['ok'] === true)
    return hasKeys(v, ['type', 'id', 'ok'], ['result']) && isJson(v['result'] ?? null);
  if (v['ok'] !== false || !hasKeys(v, ['type', 'id', 'ok', 'error'])) return false;
  const error = v['error'];
  return (
    isObject(error) &&
    hasKeys(error, ['code', 'message']) &&
    isErrorCode(error['code']) &&
    typeof error['message'] === 'string'
  );
}

/** A host → frame message, or undefined if it doesn't match `HostToFrameSchema`. */
export function parseHostMessage(data: unknown): HostToFrame | undefined {
  if (!isObject(data)) return undefined;
  const v = data;
  let valid: boolean;
  switch (v['type']) {
    case 'boot': {
      const limits = v['limits'];
      valid =
        hasKeys(
          v,
          ['type', 'html', 'css', 'js', 'props', 'theme', 'size', 'visible', 'limits'],
          ['blurPrivate', 'zoomGestures'],
        ) &&
        (v['blurPrivate'] === undefined || typeof v['blurPrivate'] === 'boolean') &&
        (v['zoomGestures'] === undefined || typeof v['zoomGestures'] === 'boolean') &&
        typeof v['html'] === 'string' &&
        typeof v['css'] === 'string' &&
        typeof v['js'] === 'string' &&
        isJsonRecord(v['props']) &&
        isTheme(v['theme']) &&
        isSize(v['size']) &&
        typeof v['visible'] === 'boolean' &&
        isObject(limits) &&
        hasKeys(limits, ['minRefreshSeconds']) &&
        isInt(limits['minRefreshSeconds'], 1);
      break;
    }
    case 'props':
      valid = hasKeys(v, ['type', 'props']) && isJsonRecord(v['props']);
      break;
    case 'resize':
      valid = hasKeys(v, ['type', 'size']) && isSize(v['size']);
      break;
    case 'visibility':
      valid = hasKeys(v, ['type', 'visible']) && typeof v['visible'] === 'boolean';
      break;
    case 'event':
      valid =
        hasKeys(v, ['type', 'event'], ['payload']) &&
        isEventName(v['event']) &&
        isJson(v['payload'] ?? null);
      break;
    case 'theme':
      valid = hasKeys(v, ['type', 'theme']) && isTheme(v['theme']);
      break;
    case 'snapshot':
      valid =
        hasKeys(v, ['type', 'id', 'scale', 'hidePrivate']) &&
        isInt(v['id'], 0) &&
        isInt(v['scale'], 1, FRAME.snapshotMaxScale) &&
        typeof v['hidePrivate'] === 'boolean';
      break;
    case 'result':
      valid = isResult(v);
      break;
    default:
      valid = false;
  }
  return valid ? (data as HostToFrame) : undefined;
}

/** The result of a `fetch` RPC, or undefined if it doesn't match `FetchResultSchema`. */
export function parseFetchResult(v: unknown): FetchResult | undefined {
  if (
    !isObject(v) ||
    !hasKeys(v, ['status', 'statusText', 'headers', 'body', 'bodyEncoding', 'fromCache']) ||
    !isInt(v['status'], 100, 599) ||
    typeof v['statusText'] !== 'string' ||
    !Array.isArray(v['headers']) ||
    !v['headers'].every(
      (h: unknown) =>
        Array.isArray(h) && h.length === 2 && typeof h[0] === 'string' && typeof h[1] === 'string',
    ) ||
    typeof v['body'] !== 'string' ||
    (v['bodyEncoding'] !== 'text' && v['bodyEncoding'] !== 'base64') ||
    typeof v['fromCache'] !== 'boolean'
  )
    return undefined;
  return v as FetchResult;
}

/** The first message on `window`: `{type: 'dp:init', protocol: 1}` (TDD §6.3). */
export const isInit = (v: unknown): boolean =>
  isObject(v) &&
  hasKeys(v, ['type', 'protocol']) &&
  v['type'] === 'dp:init' &&
  v['protocol'] === FRAME.protocol;

export type RpcMessage = Extract<FrameToHost, { type: 'rpc' }>;
export type RpcMethod = RpcMessage['method'];
export type ParamsOf<M extends RpcMethod> = Extract<RpcMessage, { method: M }>['params'];

/** Builders for everything the SDK sends (the "encoder" side of TC-RT-001). */
export const encode = {
  rpc: <M extends RpcMethod>(id: number, method: M, params: ParamsOf<M>): FrameToHost =>
    ({ type: 'rpc', id, method, params }) as FrameToHost,
  ready: (): FrameToHost => ({ type: 'ready' }),
  /** The answer to the host's `snapshot` (FR-16.2): a PNG, or a refusal. */
  snapshot: (id: number, image: Blob | undefined): FrameToHost =>
    image === undefined
      ? { type: 'snapshot', id, ok: false }
      : { type: 'snapshot', id, ok: true, image },
  error: (message: string, stack?: string): FrameToHost =>
    stack === undefined
      ? { type: 'error', message: message.slice(0, 4000) }
      : { type: 'error', message: message.slice(0, 4000), stack: stack.slice(0, 16_000) },
};
