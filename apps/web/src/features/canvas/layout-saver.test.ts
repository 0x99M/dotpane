// FR-03.4: debounced, serialized layout saves; conflict stops saving until resumed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../lib/api/client.ts';
import { LayoutSaver, type SaverStatus } from './layout-saver.ts';

const item = (x: number) => [{ instanceId: 'a', x, y: 0, w: 1, h: 1 }];

function setup(save: (items: unknown, version: number) => Promise<number>) {
  let version = 3;
  const statuses: SaverStatus[] = [];
  const onConflict = vi.fn();
  const onError = vi.fn();
  const onSaved = vi.fn((v: number) => {
    version = v;
  });
  const saver = new LayoutSaver({
    version: () => version,
    save,
    delayMs: 500,
    onStatus: (s) => statuses.push(s),
    onSaved,
    onConflict,
    onError,
  });
  return {
    saver,
    statuses,
    onConflict,
    onError,
    onSaved,
    setVersion: (v: number) => (version = v),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('LayoutSaver', () => {
  it('debounces: one PUT with the last layout, after the quiet period', async () => {
    const save = vi.fn((_items: unknown, v: number) => Promise.resolve(v + 1));
    const { saver, statuses, onSaved } = setup(save);
    saver.schedule(item(1));
    await vi.advanceTimersByTimeAsync(400);
    saver.schedule(item(2));
    await vi.advanceTimersByTimeAsync(400);
    expect(save).not.toHaveBeenCalled();
    expect(saver.busy).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(save).toHaveBeenCalledExactlyOnceWith(item(2), 3);
    expect(onSaved).toHaveBeenCalledWith(4, item(2));
    expect(statuses).toEqual(['pending', 'pending', 'saving', 'saved']);
    expect(saver.busy).toBe(false);
  });

  it('one request at a time; changes made meanwhile follow with the new version', async () => {
    let resolve!: (v: number) => void;
    const save = vi.fn(
      (_items: unknown, v: number) =>
        new Promise<number>((r) => {
          resolve = () => {
            r(v + 1);
          };
        }),
    );
    const { saver } = setup(save);
    saver.schedule(item(1));
    const first = saver.flush();
    saver.schedule(item(2));
    const second = saver.flush();
    expect(save).toHaveBeenCalledTimes(1);
    resolve(0);
    // The second PUT starts only after the first answered, with the version it returned.
    await vi.waitFor(() => {
      expect(save).toHaveBeenCalledTimes(2);
    });
    expect(save).toHaveBeenLastCalledWith(item(2), 4);
    resolve(0);
    await Promise.all([first, second]);
    expect(saver.busy).toBe(false);
  });

  it('reads the version when sending (adding a pane bumps it on the server)', async () => {
    const save = vi.fn((_items: unknown, v: number) => Promise.resolve(v + 1));
    const { saver, setVersion } = setup(save);
    saver.schedule(item(1));
    setVersion(9);
    await saver.flush();
    expect(save).toHaveBeenCalledWith(item(1), 9);
  });

  it('LAYOUT_CONFLICT: reports once, stops saving until resume()', async () => {
    const save = vi.fn<(items: unknown, v: number) => Promise<number>>(() =>
      Promise.reject(new ApiError(409, 'LAYOUT_CONFLICT', 'stale')),
    );
    const { saver, statuses, onConflict } = setup(save);
    saver.schedule(item(1));
    await saver.flush();
    expect(onConflict).toHaveBeenCalledOnce();
    expect(saver.blocked).toBe(true);
    expect(statuses.at(-1)).toBe('conflict');
    saver.schedule(item(2));
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledOnce();

    save.mockImplementation(() => Promise.resolve(10));
    saver.resume();
    expect(saver.blocked).toBe(false);
    expect(statuses.at(-1)).toBe('idle');
    saver.schedule(item(3));
    await saver.flush();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('other failures drop the change and report the error', async () => {
    const failure = new ApiError(400, 'LAYOUT_INVALID', 'overlap');
    const save = vi.fn(() => Promise.reject(failure));
    const { saver, statuses, onError } = setup(save);
    saver.schedule(item(1));
    await saver.flush();
    expect(onError).toHaveBeenCalledWith(failure);
    expect(statuses.at(-1)).toBe('error');
    expect(saver.busy).toBe(false);
    expect(saver.blocked).toBe(false);
  });

  it('flush with nothing pending does nothing; dispose stops timers and status', async () => {
    const save = vi.fn((_items: unknown, v: number) => Promise.resolve(v));
    const { saver, statuses } = setup(save);
    await saver.flush();
    expect(save).not.toHaveBeenCalled();
    saver.schedule(item(1));
    saver.dispose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).not.toHaveBeenCalled();
    saver.schedule(item(2));
    expect(statuses).toEqual(['pending']);
  });

  it('works without callbacks, with the default delay', async () => {
    const save = vi.fn((_items: unknown, v: number) => Promise.resolve(v + 1));
    const saver = new LayoutSaver({ version: () => 0, save });
    saver.schedule(item(1));
    await vi.advanceTimersByTimeAsync(599);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledOnce();
    const failing = new LayoutSaver({
      version: () => 0,
      save: () => Promise.reject(new ApiError(409, 'LAYOUT_CONFLICT', 'x')),
    });
    failing.schedule(item(1));
    await failing.flush();
    expect(failing.blocked).toBe(true);
    const erroring = new LayoutSaver({
      version: () => 0,
      save: () => Promise.reject(new Error('x')),
    });
    erroring.schedule(item(1));
    await erroring.flush();
    expect(erroring.busy).toBe(false);
  });
});
