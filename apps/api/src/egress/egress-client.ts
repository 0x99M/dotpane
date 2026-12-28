// api → egress (TDD §9.1, SEC-14). Signs each request with a fresh timestamp and nonce, bounds
// the time and the size of what comes back, and maps every egress outcome onto an api error.
// Nothing about the request (URL, headers, body) is logged here: only the reason and status.
import { randomNonceHex, signEgressRequest } from '@dotpane/crypto';
import {
  EGRESS,
  EGRESS_ERROR_STATUS,
  type EgressErrorCode,
  EgressErrorSchema,
  type EgressRequest,
  EgressRequestSchema,
  type EgressResponse,
  EgressResponseSchema,
} from '@dotpane/shared';
import type { Logger } from 'pino';

import type { Clock } from '../clock.ts';
import { AppError } from '../http/problem.ts';

/** Extra time egress gets beyond the upstream timeout before it counts as unavailable. */
export const EGRESS_GRACE_MS = 5000;
/** Response JSON beyond the base64 body (status, headers, timings). */
const RESPONSE_OVERHEAD_BYTES = 256 * 1024;

export interface EgressClientOptions {
  /** Base URL, no trailing slash (Config.egressUrl). */
  url: string;
  secret: Buffer;
  clock: Clock;
  logger: Logger;
  fetch?: typeof globalThis.fetch;
}

function unavailable(): AppError {
  return new AppError(502, 'EGRESS_UNAVAILABLE');
}

function isEgressCode(code: string): code is EgressErrorCode {
  return Object.hasOwn(EGRESS_ERROR_STATUS, code);
}

/** Reads at most `limit` bytes; undefined if the body is longer. */
async function readCapped(res: Response, limit: number): Promise<Buffer | undefined> {
  if (res.body === null) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > limit) {
      await res.body.cancel().catch(() => undefined);
      return undefined;
    }
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks, total);
}

export class EgressClient {
  readonly #url: string;
  readonly #secret: Buffer;
  readonly #clock: Clock;
  readonly #logger: Logger;
  readonly #fetch: typeof globalThis.fetch;

  constructor(options: EgressClientOptions) {
    this.#url = `${options.url}/v1/fetch`;
    this.#secret = options.secret;
    this.#clock = options.clock;
    this.#logger = options.logger;
    this.#fetch = options.fetch ?? globalThis.fetch;
  }

  /** Throws AppError: the egress error codes, or EGRESS_UNAVAILABLE for anything else. */
  async fetch(request: EgressRequest): Promise<EgressResponse> {
    const body = Buffer.from(JSON.stringify(EgressRequestSchema.parse(request)));
    if (body.length > EGRESS.maxRequestBytes)
      throw new AppError(EGRESS_ERROR_STATUS.PROXY_REQUEST_TOO_LARGE, 'PROXY_REQUEST_TOO_LARGE');
    const log = this.#logger.child({ requestId: request.requestId });

    const timestamp = String(this.#clock.now().getTime());
    const nonce = randomNonceHex();
    let res: Response;
    try {
      res = await this.#fetch(this.#url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [EGRESS.headers.timestamp]: timestamp,
          [EGRESS.headers.nonce]: nonce,
          [EGRESS.headers.signature]: signEgressRequest({
            secret: this.#secret,
            timestamp,
            nonce,
            body,
          }),
          [EGRESS.headers.requestId]: request.requestId,
        },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(request.timeoutMs + EGRESS_GRACE_MS),
      });
    } catch (e) {
      log.warn({ reason: e instanceof Error ? e.name : 'error' }, 'egress unreachable');
      throw unavailable();
    }

    // Base64 grows the body by 4/3; anything longer than that is not a response we asked for.
    const limit = Math.ceil(request.maxResponseBytes / 3) * 4 + RESPONSE_OVERHEAD_BYTES;
    let raw: Buffer | undefined;
    try {
      raw = await readCapped(res, limit);
    } catch (e) {
      log.warn({ reason: e instanceof Error ? e.name : 'error' }, 'egress response unreadable');
      throw unavailable();
    }
    if (raw === undefined) {
      log.error({ status: res.status }, 'egress response over the size bound');
      throw unavailable();
    }
    let json: unknown;
    try {
      json = JSON.parse(raw.toString('utf8'));
    } catch {
      json = undefined;
    }

    if (res.status === 200) {
      const parsed = EgressResponseSchema.safeParse(json);
      if (parsed.success) return parsed.data;
      log.error({ status: res.status }, 'egress response invalid');
      throw unavailable();
    }
    if (res.status === 401) {
      // Wrong shared secret or clock skew: an operator problem, never the pane's.
      log.error({ status: res.status }, 'egress rejected the request signature');
      throw unavailable();
    }
    const error = EgressErrorSchema.safeParse(json);
    if (error.success && isEgressCode(error.data.code)) {
      const { code } = error.data;
      log.info({ status: res.status, code }, 'egress refused the fetch');
      throw new AppError(EGRESS_ERROR_STATUS[code], code);
    }
    log.error({ status: res.status }, 'egress returned an unexpected response');
    throw unavailable();
  }
}
