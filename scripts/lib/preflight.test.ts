// TEST-PLAN §5.4: deploy:prod's first-minute checks (scripts/lib/preflight.ts), so a slip that
// would fail a gate an hour in stops the run in its first minute.
import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { browsersProblem, reachable, readWithRetries, wsHostPort } from './preflight.ts';

let server: Server;
let port = 0;
beforeAll(async () => {
  server = createServer((socket) => socket.end());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  port = typeof address === 'object' && address !== null ? address.port : 0;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('deploy:prod preflight', () => {
  it('reads the browsers address, and stops early when nothing answers there', async () => {
    expect(wsHostPort('ws://127.0.0.1:3333/')).toEqual({ host: '127.0.0.1', port: 3333 });
    expect(wsHostPort('wss://browsers.example/')).toEqual({ host: 'browsers.example', port: 443 });
    expect(wsHostPort('ws://[::1]:3333/')).toEqual({ host: '::1', port: 3333 });
    expect(wsHostPort('http://127.0.0.1:3333/')).toBeUndefined();
    expect(wsHostPort('not an address')).toBeUndefined();

    expect(await reachable('127.0.0.1', port)).toBe(true);
    // A port nothing listens on: the one just closed by a server of its own.
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const address = closed.address();
    const free = typeof address === 'object' && address !== null ? address.port : 0;
    await new Promise((resolve) => closed.close(resolve));
    expect(await reachable('127.0.0.1', free, 1000)).toBe(false);

    // None named: the gates start their own browsers.
    expect(await browsersProblem(undefined)).toBeUndefined();
    expect(await browsersProblem('')).toBeUndefined();
    expect(await browsersProblem(`ws://127.0.0.1:${String(port)}/`)).toBeUndefined();
    const gone = await browsersProblem(`ws://127.0.0.1:${String(free)}/`);
    expect(gone).toContain('pnpm e2e:browsers');
    expect(gone).toContain(`ws://127.0.0.1:${String(free)}/`);
    expect(await browsersProblem('http://127.0.0.1:3333/')).toContain('not a ws:// address');
  });

  it('tries a failed read of the live app again before giving up', async () => {
    const waits: number[] = [];
    const sleep = (ms: number) => {
      waits.push(ms);
      return Promise.resolve();
    };
    let calls = 0;
    const flaky = () => {
      calls += 1;
      if (calls === 1) return Promise.reject(new Error('fetch failed'));
      return Promise.resolve(calls === 2 ? undefined : 'abc123');
    };
    expect(await readWithRetries(flaky, 3, 5000, sleep)).toBe('abc123');
    expect(calls).toBe(3);
    expect(waits).toEqual([5000, 5000]);

    calls = 0;
    const never = (): Promise<string | undefined> => {
      calls += 1;
      return Promise.resolve(undefined);
    };
    expect(await readWithRetries(never, 3, 10, sleep)).toBeUndefined();
    expect(calls).toBe(3);
    // The first answer is kept: no read after it.
    calls = 0;
    expect(await readWithRetries(() => Promise.resolve(++calls), 3, 10, sleep)).toBe(1);
  });
});
