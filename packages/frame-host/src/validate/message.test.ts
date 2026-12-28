import { FRAME } from '@dotpane/shared';
import { describe, expect, it } from 'vitest';

import {
  checkFrameMessage,
  jsonLowerBound,
  jsonSize,
  MAX_MESSAGE_DEPTH,
  messageId,
} from './message.ts';

describe('message validation', () => {
  it('messageId reads only safe non-negative integer ids', () => {
    expect(messageId({ id: 3 })).toBe(3);
    for (const bad of [null, 'x', { id: -1 }, { id: 1.5 }, { id: '1' }, { id: 2 ** 60 }, {}])
      expect(messageId(bad)).toBeUndefined();
  });

  it('jsonSize counts UTF-8 bytes, short-cuts long strings, and fails on non-JSON', () => {
    expect(jsonSize('é')).toBe(4); // "é" → 2 quotes + 2 bytes
    expect(jsonSize('x'.repeat(100), 10)).toBe(102);
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    expect(jsonSize(cyclic)).toBeUndefined();
    expect(jsonSize(1n)).toBeUndefined();
    expect(jsonSize(undefined)).toBeUndefined();
    expect(jsonSize(() => 1)).toBeUndefined();
  });

  it('checks size, then schema, then per-method caps', () => {
    expect(checkFrameMessage({ type: 'ready' })).toEqual({ ok: true, message: { type: 'ready' } });
    expect(checkFrameMessage(undefined)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(checkFrameMessage({ type: 'ready', id: 4, x: 1 })).toEqual({
      ok: false,
      reason: 'invalid',
      code: 'VALIDATION_FAILED',
      id: 4,
    });
    const huge = 'x'.repeat(FRAME.frameToHostMaxBytes);
    expect(
      checkFrameMessage({ type: 'rpc', id: 1, method: 'fetch', params: { url: huge } }),
    ).toMatchObject({
      reason: 'too_large',
      code: 'PROXY_REQUEST_TOO_LARGE',
    });
    expect(
      checkFrameMessage({
        type: 'rpc',
        id: 1,
        method: 'log',
        params: { level: 'log', args: [huge] },
      }),
    ).toMatchObject({
      reason: 'too_large',
      code: 'VALIDATION_FAILED',
    });
    const logCap = 'x'.repeat(FRAME.logMaxBytes);
    expect(
      checkFrameMessage({
        type: 'rpc',
        id: 1,
        method: 'log',
        params: { level: 'log', args: [logCap] },
      }),
    ).toMatchObject({
      ok: false,
      reason: 'too_large',
    });
    expect(
      checkFrameMessage({
        type: 'rpc',
        id: 1,
        method: 'log',
        params: { level: 'log', args: ['ok'] },
      }).ok,
    ).toBe(true);
    const emitCap = 'x'.repeat(FRAME.emitPayloadMaxBytes - 2); // exactly 16 KB with quotes
    expect(
      checkFrameMessage({
        type: 'rpc',
        id: 1,
        method: 'emit',
        params: { event: 'e', payload: emitCap },
      }).ok,
    ).toBe(true);
    expect(
      checkFrameMessage({
        type: 'rpc',
        id: 1,
        method: 'emit',
        params: { event: 'e', payload: `${emitCap}x` },
      }),
    ).toMatchObject({ ok: false, reason: 'too_large' });
    expect(
      checkFrameMessage({ type: 'rpc', id: 1, method: 'emit', params: { event: 'e' } }).ok,
    ).toBe(true);
  });

  it('TC-HP-017 a message cheap to send but huge to measure, or deep, is refused at once (LR-56)', () => {
    const started = performance.now();
    // Four billion empty slots: nothing to post, half a gigabyte to stringify.
    const sparse = {
      type: 'rpc',
      id: 1,
      method: 'log',
      params: { level: 'info', args: new Array(2 ** 32 - 1) },
    };
    expect(checkFrameMessage(sparse)).toMatchObject({ ok: false, reason: 'too_large' });
    let deep: unknown = 1;
    for (let i = 0; i < 1500; i++) deep = [deep];
    const nested = { type: 'rpc', id: 2, method: 'emit', params: { event: 'x', payload: deep } };
    expect(checkFrameMessage(nested)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(performance.now() - started).toBeLessThan(200);
    expect(jsonLowerBound({ a: [1, 'xy'] }, 1000)).toBeLessThanOrEqual(
      JSON.stringify({ a: [1, 'xy'] }).length,
    );
    expect(jsonLowerBound(deep, 1000)).toBeUndefined();
    expect(jsonLowerBound(MAX_MESSAGE_DEPTH, 10)).toBe(1);
  });

  it('TC-HP-017 the bounded walk stops at the cap in every kind of value (LR-56)', () => {
    // A function inside an object counts nothing (JSON drops it).
    expect(jsonLowerBound({ f: () => 1 }, 100)).toBe(6);
    // An object's braces, quotes and commas alone pass the cap.
    expect(jsonLowerBound({ a: 1, b: 2, c: 3 }, 5)).toBeGreaterThan(5);
    // One long key passes it.
    expect(jsonLowerBound({ ['k'.repeat(50)]: 1 }, 10)).toBeGreaterThan(10);
    // The bound is under the cap but the JSON is not: its length decides.
    expect(jsonSize(12345, 3)).toBe(5);
  });
});
