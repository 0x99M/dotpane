// FrameHost's HostApi for a read-only canvas (FR-17.2, FR-17.3, FR-20.4): dash.fetch goes to the link's
// proxy route, which repeats only the owner's own GETs; dash.storage lives in this tab's memory
// and is never sent anywhere, so a viewer neither reads nor changes the owner's stored values.
import { type HostApi, HostApiError } from '@dotpane/frame-host';
import {
  ERROR_CODES,
  type ErrorCode,
  type JsonValue,
  type ProxyRequest,
  type ProxyResponse,
} from '@dotpane/shared';

import { type ApiClient, ApiError, errorMessage } from '../../lib/api/client.ts';
import { endpoints } from '../../lib/api/endpoints.ts';

function toHostError(error: unknown): unknown {
  if (!(error instanceof ApiError)) return error;
  const code: ErrorCode = (ERROR_CODES as readonly string[]).includes(error.code)
    ? (error.code as ErrorCode)
    : 'INTERNAL';
  return new HostApiError(code, errorMessage(error));
}

/** A link's transport: dash.fetch goes to the link's proxy route. */
export function createShareHostApi(client: ApiClient, token: string): HostApi {
  return createReadOnlyHostApi((body) =>
    client.call(endpoints.shareProxy, { params: { token }, body }),
  );
}

/**
 * A read-only canvas's transport (links, FR-17, and shares with people, FR-20): `send` posts a
 * placed pane's dash.fetch to the share's proxy route; storage stays in this tab.
 */
export function createReadOnlyHostApi(
  send: (body: { instanceId: string; request: ProxyRequest['request'] }) => Promise<ProxyResponse>,
): HostApi {
  const stores = new Map<string, Map<string, JsonValue>>();
  const store = (instanceId: string) => {
    let s = stores.get(instanceId);
    if (s === undefined) {
      s = new Map();
      stores.set(instanceId, s);
    }
    return s;
  };
  const copy = (value: JsonValue): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue;
  return {
    async proxy({ context, request }) {
      if (context.type !== 'instance')
        throw new HostApiError('FORBIDDEN', 'Only placed panes run on a shared link.');
      try {
        return await send({ instanceId: context.instanceId, request });
      } catch (error) {
        throw toHostError(error);
      }
    },
    storage: {
      get: (id, key) => {
        const value = store(id).get(key);
        return Promise.resolve(value === undefined ? undefined : copy(value));
      },
      set: (id, key, value) => {
        store(id).set(key, copy(value));
        return Promise.resolve();
      },
      remove: (id, key) => {
        store(id).delete(key);
        return Promise.resolve();
      },
      keys: (id) => Promise.resolve([...store(id).keys()]),
    },
  };
}
