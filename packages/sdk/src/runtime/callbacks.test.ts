// The wait for a reported throw's `error` event (TC-RT-032, FR-06.4, OQ-74), against a window
// whose tasks the test runs by hand. happy-dom raises its own event for a callback's throw, so
// WebKit's order (microtasks first, then a muted event) can't be shown through a frame.
import { describe, expect, it } from 'vitest';

import { guardCallbacks } from './callbacks.ts';

function fakeWindow() {
  const tasks: (() => void)[] = [];
  class Target {
    addEventListener(): void {
      // Not used here.
    }
    removeEventListener(): void {
      // Not used here.
    }
  }
  const win = {
    queueMicrotask: (fn: () => void) => {
      queueMicrotask(fn);
    },
    setTimeout: (fn: () => void) => tasks.push(fn),
    setInterval: () => 0,
    requestAnimationFrame: () => 0,
    EventTarget: Target,
  };
  const reported: unknown[] = [];
  const guard = guardCallbacks(win as unknown as Window & typeof globalThis, (error) =>
    reported.push(error),
  );
  /** Runs the oldest waiting task, as the browser would; a throw is the browser's to report. */
  const runTask = () => {
    try {
      tasks.shift()?.();
    } catch {
      // The browser raises the `error` event; the test plays that part with `skip`.
    }
  };
  const event = (error?: unknown) => ({ error }) as ErrorEvent;
  return { win, guard, reported, runTask, event, tasks };
}

const microtasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('the error event of a reported throw', () => {
  it('is skipped when it arrives muted, after the microtasks the callback queued (WebKit)', async () => {
    const { win, guard, reported, runTask, event } = fakeWindow();
    const boom = new Error('boom later');
    win.setTimeout(() => {
      throw boom;
    });
    runTask();
    expect(reported).toEqual([boom]);
    await microtasks();
    expect(guard.skip(event())).toBe(true);
    // Only that one: the next muted event is some other error's.
    expect(guard.skip(event())).toBe(false);
  });

  it('is skipped by the error it carries; another error raised meanwhile is not', () => {
    const { win, guard, runTask, event } = fakeWindow();
    const boom = new Error('boom');
    win.setTimeout(() => {
      throw boom;
    });
    runTask();
    expect(guard.skip(event(new Error('another')))).toBe(false);
    expect(guard.skip(event(boom))).toBe(true);
    expect(guard.skip(event(boom))).toBe(false);
  });

  it('is waited for until the next task and no longer', () => {
    const { win, guard, runTask, event, tasks } = fakeWindow();
    win.setTimeout(() => {
      throw new Error('one');
    });
    win.setTimeout(() => {
      throw new Error('two');
    });
    runTask();
    runTask();
    // One clearing task for the two throws.
    expect(tasks).toHaveLength(1);
    runTask();
    expect(guard.skip(event())).toBe(false);
  });
});
