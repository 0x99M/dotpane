// DashResponse (TDD §6.5, TC-RT-026) over the host's fetch result.
import type { FetchResult } from '@dotpane/shared';

import { base64ToBytes, utf8Decode, utf8Encode } from './bytes.ts';

export function createResponse(result: FetchResult): DashResponse {
  const headers = Object.create(null) as Record<string, string>; // no prototype keys
  for (const [name, value] of result.headers) {
    const key = name.toLowerCase();
    headers[key] = key in headers ? `${headers[key] ?? ''}, ${value}` : value;
  }
  Object.freeze(headers);
  const bytes = (): Uint8Array<ArrayBuffer> =>
    result.bodyEncoding === 'base64' ? base64ToBytes(result.body) : utf8Encode(result.body);
  const text = (): string =>
    result.bodyEncoding === 'base64' ? utf8Decode(base64ToBytes(result.body)) : result.body;

  return Object.freeze({
    ok: result.status >= 200 && result.status < 300,
    status: result.status,
    statusText: result.statusText,
    headers,
    fromCache: result.fromCache,
    text: () => Promise.resolve().then(text),
    json: <T>() => Promise.resolve().then(() => JSON.parse(text()) as T),
    arrayBuffer: () => Promise.resolve().then(() => bytes().buffer),
  });
}
