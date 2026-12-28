// The browser's api client. Every call goes to the same origin (`/api/...`, forwarded to the api
// by the proxy) with the CSRF headers the api requires (SEC-13), and every response is checked
// against its shared schema before the UI sees it (TC-RT-003). Errors become `ApiError`s
// carrying the RFC 9457 problem. No DOM or React here: the api's contract test imports it.
import { type ErrorCode, type Problem, ProblemSchema } from '@dotpane/shared';
import { AUTH } from '@dotpane/shared/constants';
import type * as z from 'zod';

import type { Endpoint } from './endpoints.ts';

type ParamNames<P extends string> = P extends `${string}:${infer Name}/${infer Rest}`
  ? Name | ParamNames<`/${Rest}`>
  : P extends `${string}:${infer Name}`
    ? Name
    : never;

export type PathParams<P extends string> = Record<ParamNames<P>, string | number>;

export type CallOptions<E extends Endpoint> = ([ParamNames<E['path']>] extends [never]
  ? { params?: undefined }
  : { params: PathParams<E['path']> }) &
  (E['request'] extends z.ZodType ? { body: z.input<E['request']> } : { body?: undefined }) & {
    query?: Record<string, string>;
    signal?: AbortSignal;
  };

/** Callers may leave out the options only when nothing in them is required. */
type CallArgs<E extends Endpoint> =
  Record<string, never> extends CallOptions<E>
    ? [options?: CallOptions<E>]
    : [options: CallOptions<E>];

export type CallResult<E extends Endpoint> = E['response'] extends z.ZodType
  ? z.output<E['response']>
  : undefined;

/** Api error codes, plus the two the client itself produces. */
export type ApiErrorCode = ErrorCode | 'NETWORK_ERROR' | 'INVALID_RESPONSE';

export class ApiError extends Error {
  /** HTTP status; 0 when the request never got an answer. */
  readonly status: number;
  readonly code: ApiErrorCode;
  /** The problem+json body, when there was one (extra fields such as `canvases`, `usages`). */
  readonly problem: Problem | undefined;
  /** The api's `Retry-After`, in seconds, when it named one (LR-87). */
  readonly retryAfterSeconds: number | undefined;
  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    problem?: Problem,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.problem = problem;
    this.retryAfterSeconds = retryAfterSeconds;
  }

  get requestId(): string | undefined {
    return this.problem?.requestId;
  }
}

export const isApiError = (error: unknown, code?: ApiErrorCode): error is ApiError =>
  error instanceof ApiError && (code === undefined || error.code === code);

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  /** Prefix for every path: `/api` in the browser (the default). */
  baseUrl?: string;
  fetch?: FetchLike;
}

/** Fills `:name` parameters, percent-encoding each value. */
export function buildPath(
  path: string,
  params: Readonly<Record<string, string | number>> | undefined,
): string {
  return path.replace(/:([A-Za-z]+)/g, (_, name: string) => {
    const value = params?.[name];
    if (value === undefined) throw new TypeError(`missing path parameter "${name}"`);
    // LR-57: a part that is all dots is encoded too, so the browser never resolves it as `.` or `..`.
    const part = encodeURIComponent(String(value));
    return /^\.+$/u.test(part) ? part.replaceAll('.', '%2E') : part;
  });
}

async function toError(response: Response): Promise<ApiError> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  const problem = ProblemSchema.safeParse(body);
  const retry = Number(response.headers.get('retry-after'));
  if (problem.success)
    return new ApiError(
      response.status,
      problem.data.code,
      problem.data.detail ?? problem.data.title,
      problem.data,
      Number.isFinite(retry) && retry > 0 ? retry : undefined,
    );
  // Not from the api (e.g. the web server couldn't reach it).
  return new ApiError(
    response.status,
    response.status === 401 ? 'UNAUTHENTICATED' : 'INTERNAL',
    `Request failed (${String(response.status)})`,
  );
}

export class ApiClient {
  readonly #baseUrl: string;
  readonly #fetch: FetchLike;

  constructor(options: ApiClientOptions = {}) {
    this.#baseUrl = options.baseUrl ?? '/api';
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
  }

  async call<E extends Endpoint>(endpoint: E, ...[options]: CallArgs<E>): Promise<CallResult<E>> {
    // The public signature types each endpoint's options; inside, any endpoint's options.
    const opts = options as
      | {
          params?: Readonly<Record<string, string | number>>;
          body?: unknown;
          query?: Record<string, string>;
          signal?: AbortSignal;
        }
      | undefined;
    // The endpoint's own query (e.g. `frame=1`, SEC-32) goes with every call.
    const merged = { ...endpoint.query, ...opts?.query };
    const query =
      Object.keys(merged).length === 0 ? '' : `?${new URLSearchParams(merged).toString()}`;
    const url = `${this.#baseUrl}${buildPath(endpoint.path, opts?.params)}${query}`;

    const headers: Record<string, string> = {
      accept: 'application/json',
      [AUTH.clientHeader]: AUTH.clientHeaderValue,
    };
    const init: RequestInit = { method: endpoint.method, headers, credentials: 'same-origin' };
    if (endpoint.method !== 'GET') {
      // SEC-13: non-GET requests are JSON with the client header (the browser adds Origin).
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(opts?.body ?? {});
    }
    if (opts?.signal !== undefined) init.signal = opts.signal;

    let response: Response;
    try {
      response = await this.#fetch(url, init);
    } catch (error) {
      if (opts?.signal?.aborted === true) throw error;
      throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach Dotpane. Check your connection.');
    }
    if (!response.ok) throw await toError(response);
    if (endpoint.response === null) return undefined as CallResult<E>;

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ApiError(response.status, 'INVALID_RESPONSE', 'The server sent an invalid reply.');
    }
    const parsed = endpoint.response.safeParse(body);
    if (!parsed.success)
      throw new ApiError(
        response.status,
        'INVALID_RESPONSE',
        `Unexpected reply from ${endpoint.method} ${endpoint.path}: ${parsed.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join('.')} ${i.message}`)
          .join('; ')}`,
      );
    return parsed.data as CallResult<E>;
  }
}

const FALLBACK: Partial<Record<ApiErrorCode, string>> = {
  NETWORK_ERROR: 'Could not reach Dotpane. Check your connection.',
  RATE_LIMITED: 'Too many requests. Wait a moment and try again.',
  INVALID_RESPONSE: 'The server sent an unexpected reply. Reload the page.',
  INTERNAL: 'Something went wrong on our side. Try again.',
  UNAUTHENTICATED: 'Your session has ended. Sign in again.',
};

/** Text for the user: the api's detail when it has one, else a plain sentence. */
export function errorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Try again.';
  if (error.problem?.detail !== undefined) return error.problem.detail;
  return FALLBACK[error.code] ?? error.message;
}
