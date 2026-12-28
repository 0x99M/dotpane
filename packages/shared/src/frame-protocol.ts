// Host ↔ frame protocol (TDD §6.3–6.4). The host validates every frame message with these schemas
// before acting (SEC-09); size and rate limits are enforced by @dotpane/frame-host.
import * as z from 'zod';

import { ALERTS, FRAME, isStorageKey, PROXY, STORAGE } from './constants.ts';
import { ErrorCodeSchema } from './errors.ts';
import { JsonValueSchema } from './json.ts';

/** Posted once on window with the transferred port (TDD §6.3 step 2). Carries no secrets. */
export const FrameInitSchema = z.strictObject({
  type: z.literal('dp:init'),
  protocol: z.literal(FRAME.protocol),
});

const EventName = z.string().min(1).max(FRAME.eventNameMaxLength);
const StorageKey = z.string().min(1).max(STORAGE.maxKeyLength).refine(isStorageKey, 'not . or ..');
export const FrameSizeSchema = z.strictObject({
  cols: z.int().min(1),
  rows: z.int().min(1),
  width: z.number().min(0),
  height: z.number().min(0),
  /**
   * FR-23.4: true while the pane is shown in its extended view. Sent only then, and only by the
   * app: a pane can't ask for it.
   */
  extended: z.boolean().optional(),
});
export const ThemeSchema = z.record(z.string().regex(/^--dash-[a-z-]+$/), z.string().max(200));

/** The context (instance/preview) is never chosen by the frame (TC-RT-011): params are strict. */
export const FetchParamsSchema = z
  .strictObject({
    url: z
      .string()
      .min(1)
      .max(PROXY.maxUrlLength * 2),
    method: z.enum(PROXY.methods).default('GET'),
    headers: z
      .array(z.tuple([z.string().min(1).max(256), z.string()]))
      .max(PROXY.maxHeaders)
      .default([]),
    body: z.string().optional(),
    bodyEncoding: z.enum(['text', 'base64']).default('text'),
    cache: z.int().min(0).max(PROXY.maxCacheSeconds).default(0),
  })
  .refine((p) => p.cache === 0 || p.method === 'GET', {
    path: ['cache'],
    message: 'cache is only allowed with GET',
  });

/** What the host returns for a `fetch` RPC: the proxy response without its timing. */
export const FetchResultSchema = z.strictObject({
  status: z.int().min(100).max(599),
  statusText: z.string(),
  headers: z.array(z.tuple([z.string(), z.string()])),
  body: z.string(),
  bodyEncoding: z.enum(['text', 'base64']),
  fromCache: z.boolean(),
});
export type FetchResult = z.infer<typeof FetchResultSchema>;

/**
 * A link a pane asks the app to open (FR-06.5, SEC-24): an absolute https URL with a host, no
 * user name or password in it, at most FRAME.linkMaxLength characters. The app still asks the
 * user before opening it.
 */
export const LinkUrlSchema = z
  .string()
  .max(FRAME.linkMaxLength)
  .refine((value) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    return (
      url.protocol === 'https:' && url.hostname !== '' && url.username === '' && url.password === ''
    );
  }, 'must be an https link with a host and no credentials');

/**
 * dash.alert (FR-19): plain text only. The title is one line; the body may have line breaks but
 * no other control characters. Both reach an email and a notification, so they are short.
 */
// eslint-disable-next-line no-control-regex -- control characters are what this rejects
const ONE_LINE = /^[^\u0000-\u001f\u007f]*$/u;
// eslint-disable-next-line no-control-regex -- control characters other than \n are rejected
const LINES = /^[^\u0000-\u0009\u000b-\u001f\u007f]*$/u;
export const AlertParamsSchema = z.strictObject({
  title: z.string().trim().min(1).max(ALERTS.titleMaxLength).regex(ONE_LINE),
  body: z.string().trim().max(ALERTS.bodyMaxLength).regex(LINES).optional(),
  key: z.string().min(1).max(ALERTS.keyMaxLength).regex(ONE_LINE).optional(),
});
export type AlertParams = z.infer<typeof AlertParamsSchema>;
/** What dash.alert resolves with: whether it was sent (false for a repeat of its key). */
export const AlertResultSchema = z.strictObject({ sent: z.boolean() });
export type AlertResult = z.infer<typeof AlertResultSchema>;

const RpcId = z.int().min(0).max(Number.MAX_SAFE_INTEGER);
const rpc = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.strictObject({ type: z.literal('rpc'), id: RpcId, method: z.literal(method), params });

export const FrameRpcRequestSchema = z.discriminatedUnion('method', [
  rpc('fetch', FetchParamsSchema),
  rpc('storage.get', z.strictObject({ key: StorageKey })),
  rpc('storage.set', z.strictObject({ key: StorageKey, value: JsonValueSchema })),
  rpc('storage.remove', z.strictObject({ key: StorageKey })),
  rpc('storage.keys', z.strictObject({})),
  rpc('emit', z.strictObject({ event: EventName, payload: JsonValueSchema.optional() })),
  rpc('subscribe', z.strictObject({ event: EventName })),
  rpc('unsubscribe', z.strictObject({ event: EventName })),
  rpc(
    'log',
    z.strictObject({ level: z.enum(['log', 'warn', 'error']), args: z.array(JsonValueSchema) }),
  ),
  rpc('openLink', z.strictObject({ url: LinkUrlSchema })),
  rpc('alert', AlertParamsSchema),
]);
export type FrameRpcRequest = z.infer<typeof FrameRpcRequestSchema>;
export type FrameRpcMethod = FrameRpcRequest['method'];

/**
 * A frame's answer to the host's `snapshot` (FR-16.2, OQ-100): a PNG Blob of its viewport, or a
 * refusal. The Blob arrives by structured clone, so it is checked as a Blob of the host's realm;
 * its type and size are checked by frame-host (FRAME.snapshotMaxBytes).
 */
const SnapshotReplySchema = z.discriminatedUnion('ok', [
  z.strictObject({
    type: z.literal('snapshot'),
    id: RpcId,
    ok: z.literal(true),
    image: z.instanceof(Blob),
  }),
  z.strictObject({ type: z.literal('snapshot'), id: RpcId, ok: z.literal(false) }),
]);
export type SnapshotReply = z.infer<typeof SnapshotReplySchema>;

/** Everything a frame may send over its port. */
export const FrameToHostSchema = z.union([
  FrameRpcRequestSchema,
  SnapshotReplySchema,
  z.strictObject({ type: z.literal('ready') }),
  /**
   * A zoom gesture over the pane on a board (OQ-96): Ctrl/⌘ + scroll or a pinch, which would
   * otherwise stay in the frame. `x`, `y` are where, in the frame's own CSS pixels.
   */
  z.strictObject({
    type: z.literal('zoom'),
    deltaY: z.number().min(-FRAME.zoomDeltaMax).max(FRAME.zoomDeltaMax),
    deltaMode: z.union([z.literal(0), z.literal(1)]),
    x: z.number().min(0).max(100_000),
    y: z.number().min(0).max(100_000),
  }),
  z.strictObject({
    type: z.literal('error'),
    message: z.string().max(4000),
    stack: z.string().max(16_000).optional(),
  }),
]);
export type FrameToHost = z.infer<typeof FrameToHostSchema>;

export const BootMessageSchema = z.strictObject({
  type: z.literal('boot'),
  html: z.string(),
  css: z.string(),
  js: z.string(),
  props: z.record(z.string(), JsonValueSchema),
  theme: ThemeSchema,
  size: FrameSizeSchema,
  visible: z.boolean(),
  limits: z.strictObject({ minRefreshSeconds: z.int().min(1) }),
  /** A read-only link with blurring on (FR-17.5): the SDK blurs `[data-dash-private]`. */
  blurPrivate: z.boolean().optional(),
  /** On a board (OQ-96): zoom gestures over the pane are passed to the app as `zoom`. */
  zoomGestures: z.boolean().optional(),
});

/** RPC replies, discriminated on `ok` (zod forbids two "result" variants in one union on `type`). */
export const RpcResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    type: z.literal('result'),
    id: RpcId,
    ok: z.literal(true),
    result: JsonValueSchema.optional(),
  }),
  z.strictObject({
    type: z.literal('result'),
    id: RpcId,
    ok: z.literal(false),
    error: z.strictObject({ code: ErrorCodeSchema, message: z.string() }),
  }),
]);

/** Everything the host may send over the port (validated in the SDK as defence in depth). */
export const HostToFrameSchema = z.union([
  z.discriminatedUnion('type', [
    BootMessageSchema,
    z.strictObject({ type: z.literal('props'), props: z.record(z.string(), JsonValueSchema) }),
    z.strictObject({ type: z.literal('resize'), size: FrameSizeSchema }),
    z.strictObject({ type: z.literal('visibility'), visible: z.boolean() }),
    z.strictObject({
      type: z.literal('event'),
      event: EventName,
      payload: JsonValueSchema.optional(),
    }),
    z.strictObject({ type: z.literal('theme'), theme: ThemeSchema }),
    z.strictObject({
      type: z.literal('snapshot'),
      id: RpcId,
      scale: z.int().min(1).max(FRAME.snapshotMaxScale),
      hidePrivate: z.boolean(),
    }),
  ]),
  RpcResultSchema,
]);
export type HostToFrame = z.infer<typeof HostToFrameSchema>;
export type FetchParams = z.infer<typeof FetchParamsSchema>;
export type BootMessage = z.infer<typeof BootMessageSchema>;
export type FrameSize = z.infer<typeof FrameSizeSchema>;
export type Theme = z.infer<typeof ThemeSchema>;
export type RpcResult = z.infer<typeof RpcResultSchema>;
