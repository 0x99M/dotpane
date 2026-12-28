// Errors thrown in pane callbacks, with their message (TC-RT-032, FR-04.5, OQ-74).
//
// WebKit reports an exception thrown in a timer, animation-frame, microtask or event-listener
// callback of the frame's inline pane script as "Script error." with no error object: it treats
// the script as cross-origin to the sandboxed frame's opaque origin. So the runtime wraps the
// callbacks pane code hands to those APIs. A throw is reported with the real error, then
// rethrown, so the browser still reports it (devtools, the pane's own `error` listeners), and the
// runtime skips the `error` event that follows, muted or not. Module-scope throws and promise
// rejections are not muted and need no wrapping.
//
// WebKit runs the microtasks a callback queued before it raises that `error` event, so the wait
// for the event ends at the next task, not at the next microtask (TC-E2E-015).
//
// Nothing here gives the frame anything new: errors still go out as `error` messages, which the
// host validates and size-limits like every other message (SEC-09).

type Callback = (...args: never[]) => unknown;
type Listener = ((event: Event) => unknown) | { handleEvent: (event: Event) => unknown };

export interface CallbackGuard {
  /** True for the window `error` event of a throw that was already reported. */
  skip(event: ErrorEvent): boolean;
}

export function guardCallbacks(
  win: Window & typeof globalThis,
  report: (error: unknown) => void,
): CallbackGuard {
  const queueMicrotask = win.queueMicrotask.bind(win);
  // The browser's own timer: the one pane code gets is wrapped below.
  const later = win.setTimeout.bind(win) as (handler: () => void, ms: number) => number;
  // Throws reported but whose `error` event hasn't arrived yet. The event follows the throw
  // within the same task, so anything left is cleared at the next task.
  const pending: unknown[] = [];

  const wrap = <F extends Callback>(fn: F): F =>
    function (this: unknown, ...args: Parameters<F>) {
      try {
        return fn.apply(this, args);
      } catch (error) {
        report(error);
        if (pending.push(error) === 1)
          later(() => {
            pending.length = 0;
          }, 0);
        throw error;
      }
    } as F;

  const timer = (name: 'setTimeout' | 'setInterval') => {
    const original = win[name].bind(win) as (handler: unknown, ...rest: unknown[]) => number;
    Object.defineProperty(win, name, {
      configurable: true,
      writable: true,
      value: (handler: unknown, ...rest: unknown[]) =>
        original(typeof handler === 'function' ? wrap(handler as Callback) : handler, ...rest),
    });
  };
  timer('setTimeout');
  timer('setInterval');

  const raf = win.requestAnimationFrame.bind(win);
  win.requestAnimationFrame = (callback) => raf(wrap(callback));
  win.queueMicrotask = (callback) => {
    queueMicrotask(wrap(callback));
  };

  // One wrapper per listener, so removeEventListener finds what addEventListener added.
  const wrapped = new WeakMap<object, (event: Event) => unknown>();
  const listenerFor = (listener: Listener) => {
    let fn = wrapped.get(listener);
    if (fn === undefined) {
      fn =
        typeof listener === 'function'
          ? wrap(listener)
          : wrap(function (this: unknown, event: Event) {
              return listener.handleEvent(event);
            });
      wrapped.set(listener, fn);
    }
    return fn;
  };
  const proto = win.EventTarget.prototype;
  // Called with the target as `this`, as the originals expect.
  const { addEventListener: add, removeEventListener: remove } = Object.getOwnPropertyDescriptors(
    proto,
  ) as {
    addEventListener: { value: EventTarget['addEventListener'] };
    removeEventListener: { value: EventTarget['removeEventListener'] };
  };
  proto.addEventListener = function (type, listener, options) {
    add.value.call(this, type, listener === null ? null : listenerFor(listener), options);
  };
  proto.removeEventListener = function (type, listener, options) {
    const fn = listener === null ? undefined : wrapped.get(listener);
    remove.value.call(this, type, fn ?? listener, options);
  };

  return {
    skip: (event) => {
      if (pending.length === 0) return false;
      // A muted event carries no error: it is the oldest throw still waiting. Otherwise only
      // the event of a throw reported here is skipped, never some other error's.
      const muted = event.error === undefined || event.error === null;
      const at = muted ? 0 : pending.indexOf(event.error);
      if (at < 0) return false;
      pending.splice(at, 1);
      return true;
    },
  };
}
