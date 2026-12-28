// LR-47: a Redis that accepts the connection and never answers must not hang a request.
import { createServer, type Server, type Socket } from 'node:net';

import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { API_REDIS_OPTIONS } from './options.ts';

let server: Server;
const sockets: Socket[] = [];
let port = 0;
beforeAll(async () => {
  // Answers the connection, then nothing, ever.
  server = createServer((socket) => {
    sockets.push(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  port = typeof address === 'object' && address !== null ? address.port : 0;
});
afterAll(async () => {
  for (const s of sockets) s.destroy();
  await new Promise((resolve) => server.close(resolve));
});

describe('the api’s Redis client (LR-47)', () => {
  it('TC-RL-013 a command to a Redis that never answers fails within three seconds', async () => {
    const redis = new Redis({
      host: '127.0.0.1',
      port,
      ...API_REDIS_OPTIONS,
      lazyConnect: false,
      enableOfflineQueue: true,
    });
    redis.on('error', () => undefined);
    try {
      const started = Date.now();
      await expect(redis.get('rl:any')).rejects.toThrow(/timed out/i);
      expect(Date.now() - started).toBeLessThan(3000);
    } finally {
      redis.disconnect();
    }
  });
});
