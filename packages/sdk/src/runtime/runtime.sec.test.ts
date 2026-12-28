// TC-RT-020: the runtime accepts only the first `dp:init` from window.parent (SEC-09).
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BOOT, Frame, settle } from './frame-testing.ts';

let frame: Frame;
afterEach(async () => {
  await frame.close();
});

const hostOf = (port: MessagePort) => (port as MessagePort & { host: MessagePort }).host;

describe('dp:init', () => {
  it('TC-RT-020 ignores a non-parent init, accepts the parent, then ignores later inits', async () => {
    frame = new Frame();
    const removed = vi.spyOn(frame.win, 'removeEventListener');

    const forged = frame.channel();
    frame.post({ type: 'dp:init', protocol: 1 }, { name: 'sibling' }, [forged]);
    hostOf(forged).postMessage(BOOT);
    await settle();
    expect(frame.received).toEqual([]); // nothing answers on the forged port

    const real = frame.channel();
    frame.post({ type: 'dp:init', protocol: 1 }, frame.parent, [real]);
    expect(removed).toHaveBeenCalledWith('message', expect.any(Function));
    hostOf(real).postMessage(BOOT);
    await frame.waitFor((m) => m.type === 'ready');

    const late = frame.channel();
    frame.post({ type: 'dp:init', protocol: 1 }, frame.parent, [late]);
    hostOf(late).postMessage({ ...BOOT, js: 'window.hijacked = true;' });
    await settle();
    expect(frame.received.filter((m) => m.type === 'ready')).toHaveLength(1);
    expect((frame.win as unknown as Record<string, unknown>)['hijacked']).toBeUndefined();
  });

  it('ignores parent messages that are not a valid init or carry no port', async () => {
    frame = new Frame();
    const port = frame.channel();
    frame.post({ type: 'dp:init', protocol: 2 }, frame.parent, [port]);
    frame.post({ type: 'dp:init', protocol: 1, extra: 1 }, frame.parent, [port]);
    frame.post({ type: 'dp:init', protocol: 1 }, frame.parent, []);
    frame.post('dp:init', frame.parent, [port]);
    hostOf(port).postMessage(BOOT);
    await settle();
    expect(frame.received).toEqual([]);
    // Still listening: a valid init now works.
    await frame.boot();
    expect(frame.received.filter((m) => m.type === 'ready')).toHaveLength(1);
  });
});
