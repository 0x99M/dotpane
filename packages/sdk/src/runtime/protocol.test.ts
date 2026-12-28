// The SDK's hand-written host-message parser (defence in depth; TC-RT-001 is the generated
// contract). These cover the branches the generators rarely reach.
import { ERROR_CODES } from '@dotpane/shared';
import { describe, expect, it } from 'vitest';

import {
  ERROR_CODES as SDK_ERROR_CODES,
  isInit,
  isJson,
  parseFetchResult,
  parseHostMessage,
} from './protocol.ts';

const size = { cols: 1, rows: 1, width: 0, height: 0 };
const boot = {
  type: 'boot',
  html: '',
  css: '',
  js: '',
  props: {},
  theme: {},
  size,
  visible: true,
  limits: { minRefreshSeconds: 1 },
};

describe('SDK protocol', () => {
  it('knows exactly the shared error codes (dash.d.ts DashErrorCode)', () => {
    expect([...SDK_ERROR_CODES]).toEqual([...ERROR_CODES]);
  });

  it('isJson accepts JSON values only', () => {
    expect(isJson({ a: [1, 'x', null, true, { b: -0 }] })).toBe(true);
    for (const bad of [
      undefined,
      Number.NaN,
      Infinity,
      () => 1,
      1n,
      Symbol('s'),
      [undefined],
      { a: Number.NaN },
    ])
      expect(isJson(bad)).toBe(false);
  });

  it('rejects malformed host messages', () => {
    const bad: unknown[] = [
      null,
      [],
      'boot',
      { type: 'nope' },
      { ...boot, limits: { minRefreshSeconds: 0 } },
      { ...boot, limits: { minRefreshSeconds: 1, extra: 1 } },
      { ...boot, limits: 5 },
      { ...boot, size: { ...size, cols: 0 } },
      { ...boot, size: { ...size, width: -1 } },
      { ...boot, size: { ...size, height: Number.NaN } },
      { ...boot, size: { cols: 1, rows: 1, width: 0 } },
      { ...boot, size: [] },
      { ...boot, size: { ...size, extended: 'yes' } },
      { ...boot, size: { ...size, extended: null } },
      { type: 'resize', size: { ...size, extended: 1 } },
      { type: 'resize', size: { ...size, pinned: true } },
      { ...boot, theme: { color: 'red' } },
      { ...boot, theme: { '--dash-bg': 1 } },
      { ...boot, theme: { '--dash-bg': 'x'.repeat(201) } },
      { ...boot, props: { a: undefined } },
      { ...boot, props: [] },
      { ...boot, visible: 'yes' },
      { ...boot, js: 1 },
      { ...boot, blurPrivate: 'yes' },
      { ...boot, blurPrivate: null },
      { ...boot, zoomGestures: 'yes' },
      { type: 'event', event: '' },
      { type: 'event', event: 'x'.repeat(65) },
      { type: 'event', event: 'e', payload: () => 1 },
      { type: 'result', id: -1, ok: true },
      { type: 'result', id: 1.5, ok: true },
      { type: 'result', id: 1, ok: true, result: Number.NaN },
      { type: 'result', id: 1, ok: 'yes' },
      { type: 'result', id: 1, ok: false },
      { type: 'result', id: 1, ok: false, error: { code: 'NOPE', message: '' } },
      { type: 'result', id: 1, ok: false, error: { code: 'INTERNAL' } },
      { type: 'result', id: 1, ok: false, error: { code: 'INTERNAL', message: 1 } },
      { type: 'result', id: 1, ok: false, error: 'INTERNAL' },
      { type: 'result', id: 1, ok: true, error: { code: 'INTERNAL', message: '' } },
    ];
    for (const message of bad)
      expect(parseHostMessage(message), JSON.stringify(message)).toBeUndefined();
    expect(parseHostMessage(boot)).toEqual(boot);
    expect(parseHostMessage({ ...boot, blurPrivate: true })).toEqual({
      ...boot,
      blurPrivate: true,
    });
    expect(parseHostMessage({ ...boot, zoomGestures: true })).toEqual({
      ...boot,
      zoomGestures: true,
    });
    expect(parseHostMessage({ type: 'result', id: 3, ok: true })).toBeDefined();
  });

  it('TC-RT-061 takes a size that says the pane is extended, when the app says so (FR-23.4)', () => {
    const extended = { type: 'resize', size: { ...size, extended: true } };
    expect(parseHostMessage(extended)).toEqual(extended);
    expect(parseHostMessage({ type: 'resize', size })).toEqual({ type: 'resize', size });
    expect(parseHostMessage({ ...boot, size: { ...size, extended: false } })).toEqual({
      ...boot,
      size: { ...size, extended: false },
    });
  });

  it('parses fetch results strictly', () => {
    const ok = {
      status: 200,
      statusText: 'OK',
      headers: [['a', 'b']],
      body: '',
      bodyEncoding: 'text',
      fromCache: false,
    };
    expect(parseFetchResult(ok)).toEqual(ok);
    const bad: unknown[] = [
      undefined,
      { ...ok, status: 99 },
      { ...ok, status: 600 },
      { ...ok, statusText: 1 },
      { ...ok, headers: {} },
      { ...ok, headers: [['a']] },
      { ...ok, headers: [['a', 1]] },
      { ...ok, headers: ['ab'] },
      { ...ok, body: null },
      { ...ok, bodyEncoding: 'hex' },
      { ...ok, fromCache: 'no' },
      { ...ok, extra: 1 },
    ];
    for (const result of bad) expect(parseFetchResult(result)).toBeUndefined();
  });

  it('isInit accepts only the exact init message', () => {
    expect(isInit({ type: 'dp:init', protocol: 1 })).toBe(true);
    for (const bad of [
      null,
      { type: 'dp:init' },
      { type: 'dp:init', protocol: '1' },
      { type: 'x', protocol: 1 },
    ])
      expect(isInit(bad)).toBe(false);
  });
});
