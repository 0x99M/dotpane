// The frame side of the RPC channel: replies, and the host's limits applied early (OQ-18, OQ-19).
import { FRAME } from '@dotpane/shared/constants';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { encode } from './protocol.ts';
import { RpcClient } from './rpc.ts';

describe('RpcClient', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('settles by id and ignores unknown ids', async () => {
    const sent: { id: number }[] = [];
    const rpc = new RpcClient({ postMessage: (m) => sent.push(m as { id: number }) });
    const a = rpc.call('storage.keys', {});
    const b = rpc.call('storage.keys', {});
    rpc.settle({ type: 'result', id: 999, ok: true, result: 1 });
    rpc.settle({ type: 'result', id: sent[1]?.id ?? -1, ok: true, result: ['b'] });
    rpc.settle({
      type: 'result',
      id: sent[0]?.id ?? -1,
      ok: false,
      error: { code: 'NOT_FOUND', message: 'gone' },
    });
    await expect(b).resolves.toEqual(['b']);
    await expect(a).rejects.toMatchObject({ name: 'DashError', code: 'NOT_FOUND' });
  });

  it('rejects RATE_LIMITED over 200 messages per second, then recovers', async () => {
    const sent: unknown[] = [];
    const rpc = new RpcClient({ postMessage: (m) => sent.push(m) });
    const calls = Array.from({ length: FRAME.messagesPerSecond + 5 }, () =>
      rpc.call('storage.keys', {}).catch((e: unknown) => e),
    );
    const results = await Promise.all(calls.slice(FRAME.messagesPerSecond));
    expect(results.every((e) => (e as DashError).code === 'RATE_LIMITED')).toBe(true);
    expect(sent).toHaveLength(FRAME.messagesPerSecond);
    rpc.send(encode.ready()); // also over the limit: dropped
    expect(sent).toHaveLength(FRAME.messagesPerSecond);
    vi.advanceTimersByTime(1000);
    rpc.send(encode.ready());
    expect(sent).toHaveLength(FRAME.messagesPerSecond + 1);
  });

  it('drops logs over 50 per second and oversized logs silently', () => {
    const sent: unknown[] = [];
    const rpc = new RpcClient({ postMessage: (m) => sent.push(m) });
    for (let i = 0; i < FRAME.logsPerSecond + 10; i++)
      rpc.notify('log', { level: 'log', args: [i] });
    expect(sent).toHaveLength(FRAME.logsPerSecond);
    vi.advanceTimersByTime(1000);
    rpc.notify('log', { level: 'log', args: ['x'.repeat(FRAME.frameToHostMaxBytes)] });
    expect(sent).toHaveLength(FRAME.logsPerSecond);
  });

  it('oversized non-fetch messages reject VALIDATION_FAILED', async () => {
    const rpc = new RpcClient({ postMessage: () => undefined });
    await expect(
      rpc.call('storage.set', { key: 'k', value: 'x'.repeat(FRAME.frameToHostMaxBytes) }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('error messages are truncated to the schema limits', () => {
    const message = encode.error('m'.repeat(5000), 's'.repeat(20_000));
    expect(message).toEqual({
      type: 'error',
      message: 'm'.repeat(4000),
      stack: 's'.repeat(16_000),
    });
    expect(encode.error('m')).toEqual({ type: 'error', message: 'm' });
  });

  it('holdUntilReady: RPCs and logs wait for ready(), then follow it in order; errors do not wait', async () => {
    const sent: { type: string; method?: string }[] = [];
    const rpc = new RpcClient(
      { postMessage: (m) => sent.push(m as { type: string; method?: string }) },
      { holdUntilReady: true },
    );
    rpc.notify('log', { level: 'log', args: ['top'] });
    const fetched = rpc.call('fetch', {
      url: 'https://x.example.org/',
      method: 'GET',
      headers: [],
      bodyEncoding: 'text',
      cache: 0,
    });
    rpc.send(encode.error('boom'));
    expect(sent.map((m) => m.type)).toEqual(['error']);
    rpc.ready();
    rpc.ready(); // only once
    expect(sent.map((m) => m.method ?? m.type)).toEqual(['error', 'ready', 'log', 'fetch']);
    rpc.notify('log', { level: 'log', args: ['later'] });
    expect(sent.at(-1)?.method).toBe('log');
    const fetchMessage = sent[3] as unknown as { id: number };
    rpc.settle({ type: 'result', id: fetchMessage.id, ok: true, result: null });
    await expect(fetched).resolves.toBeNull();
  });

  it('without holdUntilReady, ready() does nothing and RPCs go at once', () => {
    const sent: unknown[] = [];
    const rpc = new RpcClient({ postMessage: (m) => sent.push(m) });
    rpc.ready();
    void rpc.call('storage.keys', {}).catch(() => undefined);
    expect(sent).toHaveLength(1);
  });
});
