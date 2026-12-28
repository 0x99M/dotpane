// FrameHost's HostApi over the web api client: dash.fetch → POST /api/v1/proxy, dash.storage →
// /api/v1/instances/:id/storage. Failures reach the pane as DashErrors with the api's code.
import { type HostApi, HostApiError } from '@dotpane/frame-host';
import { ERROR_CODES, type ErrorCode } from '@dotpane/shared';

import { type ApiClient, ApiError, errorMessage } from '../../lib/api/client.ts';
import { endpoints } from '../../lib/api/endpoints.ts';

function toHostError(error: unknown): unknown {
  if (!(error instanceof ApiError)) return error;
  const code: ErrorCode = (ERROR_CODES as readonly string[]).includes(error.code)
    ? (error.code as ErrorCode)
    : 'INTERNAL'; // NETWORK_ERROR, INVALID_RESPONSE: client-side, not api codes
  return new HostApiError(code, errorMessage(error));
}

async function wrap<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw toHostError(error);
  }
}

/**
 * FR-19.4: a browser notification for an alert, if the user allowed them and isn't looking at
 * the page already (then the pane itself is in front of them). Its text is the pane's, as plain
 * text; a click brings the app's tab forward.
 */
export function notifyAlert(title: string, body: string | undefined): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  try {
    const n = new Notification(title, { body: body ?? '' });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Some browsers allow notifications only from a service worker: Account still lists it.
  }
}

/**
 * LR-87: a call refused only for being one too many at once, or a moment too early, is sent again
 * after the wait the api names (a few seconds at most, three times) before the pane hears of it.
 * On Free, panes that load together go over the plan's calls in flight at once.
 */
export const PROXY_RETRIES = 3;
export const PROXY_RETRY_MAX_SECONDS = 5;

async function withRetries<T>(
  call: () => Promise<T>,
  sleep: (ms: number) => Promise<void>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      const wait = error instanceof ApiError ? error.retryAfterSeconds : undefined;
      if (
        !(error instanceof ApiError) ||
        error.code !== 'RATE_LIMITED' ||
        wait === undefined ||
        wait > PROXY_RETRY_MAX_SECONDS ||
        attempt >= PROXY_RETRIES
      )
        throw error;
      await sleep(wait * 1000 * (1 + Math.random() * 0.2));
    }
  }
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createHostApi(
  client: ApiClient,
  sleep: (ms: number) => Promise<void> = realSleep,
): HostApi {
  return {
    proxy: (request) =>
      wrap(() => withRetries(() => client.call(endpoints.proxy, { body: request }), sleep)),
    alert: (instanceId, alert) =>
      wrap(async () => {
        const result = await client.call(endpoints.createAlert, { body: { instanceId, ...alert } });
        if (result.sent) notifyAlert(alert.title, alert.body);
        return { sent: result.sent };
      }),
    // LR-88: storage calls get the same short wait-and-retry as dash.fetch, so a busy moment
    // doesn't leave a pane without its saved data.
    storage: {
      get: (id, key) =>
        wrap(async () => {
          try {
            return (
              await withRetries(
                () => client.call(endpoints.storageGet, { params: { id, key } }),
                sleep,
              )
            ).value;
          } catch (error) {
            if (error instanceof ApiError && error.code === 'NOT_FOUND') return undefined;
            throw error;
          }
        }),
      set: (id, key, value) =>
        wrap(() =>
          withRetries(
            () => client.call(endpoints.storagePut, { params: { id, key }, body: { value } }),
            sleep,
          ),
        ),
      remove: (id, key) =>
        wrap(() =>
          withRetries(() => client.call(endpoints.storageDelete, { params: { id, key } }), sleep),
        ),
      keys: (id) =>
        wrap(
          async () =>
            (await withRetries(() => client.call(endpoints.storageKeys, { params: { id } }), sleep))
              .keys,
        ),
    },
  };
}
