// api → egress contract (TDD §9.1). Both services validate with these schemas.
import * as z from 'zod';

import { EGRESS, PROXY } from './constants.ts';
import { HttpMethodSchema } from './api.ts';
import { type ErrorCode, ErrorCodeSchema } from './errors.ts';

export const EgressRequestSchema = z.strictObject({
  requestId: z.string().min(1).max(128),
  method: HttpMethodSchema,
  url: z
    .string()
    .min(1)
    .max(PROXY.maxUrlLength * 4),
  headers: z.array(z.tuple([z.string().min(1).max(256), z.string()])).max(PROXY.maxHeaders + 4),
  /** Always base64 (OQ-41); null for no body. */
  body: z.base64().nullable(),
  allowedHosts: z.array(z.string().min(1)).min(1),
  timeoutMs: z.int().min(1).max(EGRESS.maxTimeoutMs),
  maxResponseBytes: z
    .int()
    .min(1)
    .max(64 * 1024 * 1024),
});
export type EgressRequest = z.infer<typeof EgressRequestSchema>;

export const EgressResponseSchema = z.strictObject({
  status: z.int().min(100).max(599),
  statusText: z.string(),
  headers: z.array(z.tuple([z.string(), z.string()])),
  body: z.base64(),
  durationMs: z.int().min(0),
  resolvedAddress: z.union([z.ipv4(), z.ipv6()]),
});
export type EgressResponse = z.infer<typeof EgressResponseSchema>;

export const EgressErrorSchema = z.strictObject({ code: ErrorCodeSchema, message: z.string() });
export type EgressError = z.infer<typeof EgressErrorSchema>;

/**
 * The errors egress returns and their HTTP status. The api maps egress errors with this same
 * table rather than trusting the status line it receives.
 */
export const EGRESS_ERROR_STATUS = {
  VALIDATION_FAILED: 400,
  PROXY_URL_INVALID: 400,
  PROXY_HOST_NOT_ALLOWED: 403,
  PROXY_BLOCKED_ADDRESS: 403,
  PROXY_REQUEST_TOO_LARGE: 413,
  PROXY_DNS_FAILED: 502,
  PROXY_RESPONSE_TOO_LARGE: 502,
  PROXY_UPSTREAM_ERROR: 502,
  PROXY_TIMEOUT: 504,
} as const satisfies Partial<Record<ErrorCode, number>>;
export type EgressErrorCode = keyof typeof EGRESS_ERROR_STATUS;
