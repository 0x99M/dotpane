// Checks deploy:prod makes in its first minute, before an hour of gates, for the slips that cost a
// whole run on 2026-12-08: the Playwright container gone (every browser test then fails to
// connect, minutes into G1–G4), files Prettier would change (found only after ESLint, G1), and one
// failed read of the live app ending the run before it started.
import { connect } from 'node:net';

/** Host and port of a `ws://` or `wss://` address, or undefined if it isn't one. */
export function wsHostPort(endpoint: string): { host: string; port: number } | undefined {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return undefined;
  const port = url.port === '' ? (url.protocol === 'wss:' ? 443 : 80) : Number(url.port);
  // `new URL` keeps the brackets of an IPv6 host; a socket wants the bare address.
  return { host: url.hostname.replace(/^\[(.*)\]$/u, '$1'), port };
}

/** Whether something accepts a TCP connection at host:port within `timeoutMs`. */
export function reachable(host: string, port: number, timeoutMs = 3000): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ host, port });
    const finish = (ok: boolean) => {
      socket.destroy();
      done(ok);
    };
    socket.setTimeout(timeoutMs, () => {
      finish(false);
    });
    socket.once('connect', () => {
      finish(true);
    });
    socket.once('error', () => {
      finish(false);
    });
  });
}

/**
 * Why the browsers the gates were told to use can't be reached, or undefined when they can or
 * none were named (the gates then start their own).
 */
export async function browsersProblem(
  endpoint: string | undefined,
  canReach: (host: string, port: number) => Promise<boolean> = reachable,
): Promise<string | undefined> {
  if (endpoint === undefined || endpoint === '') return undefined;
  const at = wsHostPort(endpoint);
  if (at === undefined) return `PW_TEST_CONNECT_WS_ENDPOINT is not a ws:// address: ${endpoint}`;
  if (await canReach(at.host, at.port)) return undefined;
  return (
    `nothing answers at PW_TEST_CONNECT_WS_ENDPOINT (${endpoint}): start the browsers with ` +
    '`pnpm e2e:browsers` (and check `docker ps | grep pw-server`), then run deploy:prod again'
  );
}

/**
 * `read` until it gives a value, at most `tries` times with `waitMs` between tries; undefined if
 * none did. A read that throws counts as giving nothing.
 */
export async function readWithRetries<T>(
  read: () => Promise<T | undefined>,
  tries = 3,
  waitMs = 5000,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<T | undefined> {
  for (let i = 0; i < tries; i += 1) {
    if (i > 0) await sleep(waitMs);
    try {
      const value = await read();
      if (value !== undefined) return value;
    } catch {
      // Tried again below, as a read that gave nothing.
    }
  }
  return undefined;
}
