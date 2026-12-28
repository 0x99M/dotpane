// The api's Redis client options. LR-47: a command that gets no answer (Redis stuck under memory
// pressure, a long snapshot, a lost packet) fails after COMMAND_TIMEOUT_MS instead of holding the
// request forever; everything that reads Redis already fails closed on an error.
export const REDIS_COMMAND_TIMEOUT_MS = 2000;
export const REDIS_CONNECT_TIMEOUT_MS = 5000;

export const API_REDIS_OPTIONS = {
  lazyConnect: true,
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  commandTimeout: REDIS_COMMAND_TIMEOUT_MS,
  connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
} as const;
