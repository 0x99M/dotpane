// TC-RT-022…025: dash.refresh scheduling (fake timers).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RefreshScheduler } from './refresh.ts';

function setup(minSeconds = 15) {
  let visible = true;
  const reported: unknown[] = [];
  const scheduler = new RefreshScheduler({
    minSeconds,
    isVisible: () => visible,
    report: (e) => reported.push(e),
  });
  const setVisible = (v: boolean) => {
    visible = v;
    scheduler.visibilityChanged(v);
  };
  return { scheduler, setVisible, reported };
}

describe('RefreshScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('TC-RT-022 clamps to the minimum and runs immediately, then every 15 s', async () => {
    const { scheduler } = setup(15);
    const fn = vi.fn();
    scheduler.add(5, fn);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fn).toHaveBeenCalledTimes(4);
  });

  it('uses the given interval when it is above the minimum, and the minimum for non-numbers', async () => {
    const { scheduler } = setup(15);
    const slow = vi.fn();
    const odd = vi.fn();
    scheduler.add(60, slow);
    scheduler.add(Number.NaN, odd);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(slow).toHaveBeenCalledTimes(2);
    expect(odd).toHaveBeenCalledTimes(5);
  });

  it('TC-RT-023 never runs twice at once, and skipped ticks are not queued', async () => {
    const { scheduler } = setup(15);
    let active = 0;
    let maxActive = 0;
    const starts: number[] = [];
    scheduler.add(15, async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      starts.push(Date.now());
      await new Promise((r) => setTimeout(r, 40_000));
      active--;
    });
    const t0 = Date.now();
    await vi.advanceTimersByTimeAsync(100_000);
    expect(maxActive).toBe(1);
    // Runs at 0 (until 40), skips 15 and 30, runs at 45 (until 85), skips 60 and 75, runs at 90.
    expect(starts.map((t) => (t - t0) / 1000)).toEqual([0, 45, 90]);
  });

  it('TC-RT-024 pauses while hidden and catches up once when a tick was missed', async () => {
    const { scheduler, setVisible } = setup(15);
    const fn = vi.fn();
    scheduler.add(15, fn);
    expect(fn).toHaveBeenCalledTimes(1);
    setVisible(false);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(fn).toHaveBeenCalledTimes(1); // no runs while hidden
    setVisible(true);
    expect(fn).toHaveBeenCalledTimes(2); // exactly one immediate run
    await vi.advanceTimersByTimeAsync(14_999);
    expect(fn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(3); // the normal rhythm restarts from the catch-up run
  });

  it('TC-RT-024 does not run on becoming visible when no tick was missed', async () => {
    const { scheduler, setVisible } = setup(15);
    const fn = vi.fn();
    scheduler.add(15, fn);
    await vi.advanceTimersByTimeAsync(2_000);
    setVisible(false);
    await vi.advanceTimersByTimeAsync(5_000);
    setVisible(true);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(fn).toHaveBeenCalledTimes(2); // the regular tick at 15 s
  });

  it('a refresh started while hidden runs when the pane is first shown', () => {
    const { scheduler, setVisible } = setup(15);
    setVisible(false);
    const fn = vi.fn();
    scheduler.add(15, fn);
    expect(fn).not.toHaveBeenCalled();
    setVisible(true);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('TC-RT-025 stop() ends all further runs, including catch-up', async () => {
    const { scheduler, setVisible } = setup(15);
    const fn = vi.fn();
    const stop = scheduler.add(15, fn);
    setVisible(false);
    await vi.advanceTimersByTimeAsync(20_000);
    stop();
    setVisible(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('reports errors thrown or rejected by fn and keeps running', async () => {
    const { scheduler, reported } = setup(15);
    let n = 0;
    scheduler.add(15, () => {
      n++;
      if (n === 1) throw new Error('sync');
      return Promise.reject(new Error('async'));
    });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(n).toBe(2);
    expect(reported.map((e) => (e as Error).message)).toEqual(['sync', 'async']);
  });

  it('does not catch up while a run is still in progress', async () => {
    const { scheduler, setVisible } = setup(15);
    let runs = 0;
    scheduler.add(15, async () => {
      runs++;
      await new Promise((r) => setTimeout(r, 30_000));
    });
    setVisible(false);
    await vi.advanceTimersByTimeAsync(16_000); // tick at 15 s is missed while the first run is busy
    setVisible(true);
    expect(runs).toBe(1);
  });
});
