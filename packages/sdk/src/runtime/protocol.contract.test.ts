// TC-RT-001: every FrameMessage variant, generated with fast-check, built by the SDK's encoder is
// accepted by frame-host's validator (and the shared schema); every host message the shared schema
// accepts is accepted by the SDK's hand-written parser; and invalid mutations are rejected on
// both sides (SEC-09).
import { checkFrameMessage } from '@dotpane/frame-host';
import {
  ERROR_CODES,
  FRAME,
  FrameToHostSchema,
  HostToFrameSchema,
  type JsonValue,
  PROXY,
  isStorageKey,
  STORAGE,
} from '@dotpane/shared';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { encode, parseHostMessage } from './protocol.ts';

/** JSON values (fast-check's JsonValue and zod's JSONType are the same thing, typed differently). */
const json = fc.jsonValue({ maxDepth: 3 }) as fc.Arbitrary<JsonValue>;
// Keys dash.storage sends: `.` and `..` it refuses before encoding (LR-57).
const key = fc.string({ minLength: 1, maxLength: STORAGE.maxKeyLength }).filter(isStorageKey);
const eventName = fc.string({ minLength: 1, maxLength: FRAME.eventNameMaxLength });
const id = fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER });
const method = fc.constantFrom(...PROXY.methods);
// `extended` (FR-23.4) is there only while a pane is shown in its extended view.
const size = fc.record(
  {
    cols: fc.integer({ min: 1, max: 24 }),
    rows: fc.integer({ min: 1, max: 40 }),
    width: fc.double({ min: 0, max: 5000, noNaN: true }),
    height: fc.double({ min: 0, max: 5000, noNaN: true }),
    extended: fc.boolean(),
  },
  { requiredKeys: ['cols', 'rows', 'width', 'height'] },
);
const theme = fc.dictionary(
  fc.stringMatching(/^--dash-[a-z-]{1,12}$/),
  fc.string({ maxLength: 200 }),
  { maxKeys: 8 },
);
const props = fc.dictionary(fc.string({ maxLength: 10 }), json, { maxKeys: 5 });

const fetchParams = fc
  .record(
    {
      url: fc.webUrl(),
      method,
      headers: fc.array(fc.tuple(fc.string({ minLength: 1, maxLength: 20 }), fc.string()), {
        maxLength: 5,
      }),
      body: fc.string({ maxLength: 100 }),
      bodyEncoding: fc.constantFrom('text' as const, 'base64' as const),
      cache: fc.integer({ min: 0, max: PROXY.maxCacheSeconds }),
    },
    { requiredKeys: ['url'] },
  )
  .map((p) =>
    p.cache !== undefined && p.cache > 0 && p.method !== 'GET' ? { ...p, cache: 0 } : p,
  );

/** Frame → host, built only with the SDK's `encode`. */
const frameToHost = fc.oneof(
  fc.constant(encode.ready()),
  fc
    .tuple(
      fc.string({ maxLength: 5000 }),
      fc.option(fc.string({ maxLength: 100 }), { nil: undefined }),
    )
    .map(([m, s]) => encode.error(m, s)),
  fc.tuple(id, fetchParams).map(([i, p]) => encode.rpc(i, 'fetch', p as never)),
  fc.tuple(id, key).map(([i, k]) => encode.rpc(i, 'storage.get', { key: k })),
  fc.tuple(id, key, json).map(([i, k, v]) => encode.rpc(i, 'storage.set', { key: k, value: v })),
  fc.tuple(id, key).map(([i, k]) => encode.rpc(i, 'storage.remove', { key: k })),
  id.map((i) => encode.rpc(i, 'storage.keys', {})),
  fc
    .tuple(id, eventName, fc.option(json, { nil: undefined }))
    .map(([i, e, p]) =>
      encode.rpc(i, 'emit', p === undefined ? { event: e } : { event: e, payload: p }),
    ),
  fc.tuple(id, eventName).map(([i, e]) => encode.rpc(i, 'subscribe', { event: e })),
  fc.tuple(id, eventName).map(([i, e]) => encode.rpc(i, 'unsubscribe', { event: e })),
  fc
    .tuple(
      id,
      fc.constantFrom('log' as const, 'warn' as const, 'error' as const),
      fc.array(json, { maxLength: 4 }),
    )
    .map(([i, level, args]) => encode.rpc(i, 'log', { level, args })),
  fc
    .tuple(id, fc.boolean())
    .map(([i, ok]) =>
      encode.snapshot(i, ok ? new Blob([new Uint8Array(8)], { type: 'image/png' }) : undefined),
    ),
);

const hostToFrame = fc.oneof(
  fc.record({
    type: fc.constant('boot' as const),
    html: fc.string(),
    css: fc.string(),
    js: fc.string(),
    props,
    theme,
    size,
    visible: fc.boolean(),
    limits: fc.record({ minRefreshSeconds: fc.integer({ min: 1, max: 3600 }) }),
  }),
  fc.record({ type: fc.constant('props' as const), props }),
  fc.record({ type: fc.constant('resize' as const), size }),
  fc.record({ type: fc.constant('visibility' as const), visible: fc.boolean() }),
  fc.record(
    { type: fc.constant('event' as const), event: eventName, payload: json },
    { requiredKeys: ['type', 'event'] },
  ),
  fc.record({ type: fc.constant('theme' as const), theme }),
  fc.record({
    type: fc.constant('snapshot' as const),
    id,
    scale: fc.integer({ min: 1, max: FRAME.snapshotMaxScale }),
    hidePrivate: fc.boolean(),
  }),
  fc.record(
    { type: fc.constant('result' as const), id, ok: fc.constant(true as const), result: json },
    { requiredKeys: ['type', 'id', 'ok'] },
  ),
  fc.record({
    type: fc.constant('result' as const),
    id,
    ok: fc.constant(false as const),
    error: fc.record({ code: fc.constantFrom(...ERROR_CODES), message: fc.string() }),
  }),
);

type Obj = Record<string, unknown>;
const clone = <T>(v: T): T => structuredClone(v);

/** Mutations that make any message invalid, at the top level or one level down. */
const mutations: [string, (m: Obj) => Obj | undefined][] = [
  ['unknown top-level key', (m) => ({ ...m, intruder: 1 })],
  ['wrong type tag', (m) => ({ ...m, type: 'bogus' })],
  ['type removed', (m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== 'type'))],
  [
    'unknown key in the first nested object',
    (m) => {
      const entry = Object.entries(m).find(
        ([k, v]) =>
          typeof v === 'object' &&
          v !== null &&
          !Array.isArray(v) &&
          !['props', 'theme', 'result', 'payload'].includes(k),
      );
      if (entry === undefined) return undefined;
      return { ...m, [entry[0]]: { ...(entry[1] as Obj), intruder: 1 } };
    },
  ],
  [
    'a string field set to a number',
    (m) => {
      const entry = Object.entries(m).find(
        ([k, v]) => typeof v === 'string' && !['type', 'result', 'payload'].includes(k),
      );
      return entry === undefined ? undefined : { ...m, [entry[0]]: 42 };
    },
  ],
];

describe('frame protocol contract', () => {
  it('TC-RT-001 frame → host: every SDK-encoded message passes frame-host validation', () => {
    fc.assert(
      fc.property(frameToHost, (message) => {
        const sent = clone(message); // what postMessage delivers
        expect(FrameToHostSchema.safeParse(sent).success).toBe(true);
        expect(checkFrameMessage(sent).ok).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });

  it('TC-RT-001 host → frame: every schema-valid host message passes the SDK parser', () => {
    fc.assert(
      fc.property(hostToFrame, (message) => {
        const sent = clone(message);
        expect(HostToFrameSchema.safeParse(sent).success).toBe(true);
        expect(parseHostMessage(sent)).toBeDefined();
      }),
      { numRuns: 2000 },
    );
  });

  it('TC-RT-001 invalid mutations are rejected by both sides', () => {
    fc.assert(
      fc.property(frameToHost, fc.constantFrom(...mutations), (message, [name, mutate]) => {
        const bad = mutate(clone(message));
        if (bad === undefined) return;
        expect(checkFrameMessage(bad).ok, name).toBe(false);
        expect(FrameToHostSchema.safeParse(bad).success, name).toBe(false);
      }),
      { numRuns: 2000 },
    );
    fc.assert(
      fc.property(hostToFrame, fc.constantFrom(...mutations), (message, [name, mutate]) => {
        const bad = mutate(clone(message));
        if (bad === undefined) return;
        expect(HostToFrameSchema.safeParse(bad).success, name).toBe(false);
        expect(parseHostMessage(bad), name).toBeUndefined();
      }),
      { numRuns: 2000 },
    );
  });
});
