// RFC 9457 problem+json (TDD §5.1). Every error the api returns goes through `toProblem`, so the
// response shape is uniform and nothing from an unexpected error (message, stack, input) leaks
// into the body (TC-OBS-004).
import { KmsUnavailableError } from '@dotpane/crypto';
import { RepositoryConflict } from '@dotpane/db';
import { type ErrorCode, type Problem } from '@dotpane/shared';
import { HttpException } from '@nestjs/common';

export interface FieldError {
  path: string;
  message: string;
  file?: string;
}

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly detail: string | undefined;
  readonly errors: readonly FieldError[] | undefined;
  readonly headers: Readonly<Record<string, string>>;
  readonly canvases: Problem['canvases'];
  readonly usages: Problem['usages'];
  constructor(
    status: number,
    code: ErrorCode,
    detail?: string,
    extra: {
      errors?: readonly FieldError[];
      headers?: Record<string, string>;
      canvases?: Problem['canvases'];
      usages?: Problem['usages'];
    } = {},
  ) {
    super(detail ?? code);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.errors = extra.errors;
    this.headers = extra.headers ?? {};
    this.canvases = extra.canvases;
    this.usages = extra.usages;
  }
}

const TITLES: Partial<Record<ErrorCode, string>> = {
  UNAUTHENTICATED: 'Sign in required',
  FORBIDDEN: 'Forbidden',
  NOT_FOUND: 'Not found',
  VALIDATION_FAILED: 'Invalid request',
  CSRF_REJECTED: 'Request rejected',
  RATE_LIMITED: 'Too many requests',
  LIMIT_REACHED: 'Limit reached',
  PLAN_CHANGE_UNAVAILABLE: 'Plan can’t be changed now',
  LAYOUT_CONFLICT: 'Layout changed elsewhere',
  DRAFT_CONFLICT: 'Draft changed elsewhere',
  LAYOUT_INVALID: 'Invalid layout',
  PANE_IN_USE: 'Pane in use',
  SECRET_IN_USE: 'Secret in use',
  KMS_UNAVAILABLE: 'Key service unavailable',
  SERVICE_BUSY: 'Service busy',
  INTERNAL: 'Internal error',
};

export interface ProblemResponse {
  status: number;
  body: Problem;
  headers: Readonly<Record<string, string>>;
  /** True when the error was unexpected and should be logged with its stack. */
  unexpected: boolean;
}

function problem(
  status: number,
  code: ErrorCode,
  requestId: string,
  detail?: string,
  errors?: readonly FieldError[],
  extensions: Pick<Problem, 'canvases' | 'usages'> = {},
): Problem {
  return {
    type: `https://dotpane.com/problems/${code.toLowerCase().replaceAll('_', '-')}`,
    title: TITLES[code] ?? code,
    status,
    code,
    ...(detail === undefined ? {} : { detail }),
    requestId,
    ...(errors === undefined ? {} : { errors: [...errors] }),
    ...(extensions.canvases === undefined ? {} : { canvases: [...extensions.canvases] }),
    ...(extensions.usages === undefined ? {} : { usages: [...extensions.usages] }),
  };
}

/** Fastify's own errors carry a statusCode and an FST_* code. Their messages are never echoed. */
function fastifyStatus(e: unknown): number | undefined {
  if (typeof e !== 'object' || e === null) return undefined;
  const status = (e as { statusCode?: unknown }).statusCode;
  const code = (e as { code?: unknown }).code;
  return typeof status === 'number' && typeof code === 'string' && code.startsWith('FST_')
    ? status
    : undefined;
}

/** Rules the repositories enforce atomically (limits, layout versions) → their 409s. */
const CONFLICTS: Record<RepositoryConflict['reason'], [ErrorCode, string]> = {
  limit_reached: ['LIMIT_REACHED', 'You have reached the limit for this resource.'],
  layout_conflict: ['LAYOUT_CONFLICT', 'The layout changed elsewhere. Reload the canvas.'],
  layout_invalid: ['LAYOUT_INVALID', 'The panes on this canvas would not fit.'],
};

/**
 * LR-67: Postgres gave up in time (a statement, a lock or an idle transaction ran out, or no
 * connection came free): a 503 to retry, not a 500.
 */
const DB_TIMEOUT_CODES: ReadonlySet<string> = new Set(['57014', '55P03', '25P03']);
function isDbTimeout(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const code = (e as { code?: unknown }).code;
  if (typeof code === 'string' && DB_TIMEOUT_CODES.has(code)) return true;
  const cause = (e as { cause?: unknown }).cause;
  if (cause !== undefined && cause !== e && isDbTimeout(cause)) return true;
  return e.message.includes('timeout exceeded when trying to connect');
}

export function toProblem(e: unknown, requestId: string): ProblemResponse {
  if (isDbTimeout(e)) {
    const detail = 'The service is busy. Try again in a few seconds.';
    return {
      status: 503,
      body: problem(503, 'SERVICE_BUSY', requestId, detail),
      headers: { 'retry-after': '5' },
      unexpected: true,
    };
  }
  if (e instanceof KmsUnavailableError) {
    // Logged (an outage the operator should see); the body says only that the KMS is down.
    const detail = 'The key service is unavailable. Try again shortly.';
    return {
      status: 503,
      body: problem(503, 'KMS_UNAVAILABLE', requestId, detail),
      headers: {},
      unexpected: true,
    };
  }
  if (e instanceof RepositoryConflict) {
    const [code, detail] = CONFLICTS[e.reason];
    return {
      status: 409,
      body: problem(409, code, requestId, detail),
      headers: {},
      unexpected: false,
    };
  }
  if (e instanceof AppError) {
    return {
      status: e.status,
      body: problem(e.status, e.code, requestId, e.detail, e.errors, {
        ...(e.canvases === undefined ? {} : { canvases: e.canvases }),
        ...(e.usages === undefined ? {} : { usages: e.usages }),
      }),
      headers: e.headers,
      unexpected: false,
    };
  }
  if (e instanceof HttpException) {
    const status = e.getStatus();
    if (status === 404)
      return { status, body: problem(404, 'NOT_FOUND', requestId), headers: {}, unexpected: false };
    if (status < 500)
      return {
        status,
        body: problem(status, 'VALIDATION_FAILED', requestId),
        headers: {},
        unexpected: false,
      };
  }
  const status = fastifyStatus(e);
  if (status !== undefined && status >= 400 && status < 500) {
    const code: ErrorCode = status === 404 ? 'NOT_FOUND' : 'VALIDATION_FAILED';
    return { status, body: problem(status, code, requestId), headers: {}, unexpected: false };
  }
  return { status: 500, body: problem(500, 'INTERNAL', requestId), headers: {}, unexpected: true };
}
