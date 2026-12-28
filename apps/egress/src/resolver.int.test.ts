// LR-43: names whose server never answers must not hold up anyone else's calls. The resolver is
// pointed at a UDP socket that swallows every query.
import { createSocket, type Socket } from 'node:dgram';
import { deflate } from 'node:zlib';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createSystemResolver } from './app.ts';

let silent: Socket;
let server = '';
beforeAll(async () => {
  silent = createSocket('udp4');
  silent.on('message', () => undefined);
  await new Promise<void>((resolve) => silent.bind(0, '127.0.0.1', resolve));
  server = `127.0.0.1:${String(silent.address().port)}`;
});
afterAll(() => {
  silent.close();
});

/** Work that needs libuv's thread pool, as `dns.lookup` did. */
const poolTask = () =>
  new Promise<void>((resolve, reject) => {
    deflate(Buffer.alloc(1024), (e) => {
      if (e === null) resolve();
      else reject(e);
    });
  });

describe('the egress resolver (LR-43)', () => {
  it('TC-EG-035 lookups that get no answer end after their timeout and leave the thread pool free', async () => {
    const resolve = createSystemResolver([server]);
    const started = Date.now();
    const hanging = Array.from({ length: 8 }, (_, i) =>
      resolve(`never-${String(i)}.example`).then(
        () => 'answered',
        () => 'failed',
      ),
    );
    // Meanwhile the thread pool still runs other work at once.
    const poolStart = Date.now();
    await Promise.all([poolTask(), poolTask(), poolTask(), poolTask(), poolTask()]);
    expect(Date.now() - poolStart).toBeLessThan(1000);
    expect(await Promise.all(hanging)).toEqual(Array(8).fill('failed'));
    expect(Date.now() - started).toBeLessThan(4000);
  });
});
