import * as z from 'zod';

/** TDD §5.3 (all codes the api, egress and SDK may return). */
export const ERROR_CODES = [
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION_FAILED',
  'CSRF_REJECTED',
  'RATE_LIMITED',
  'QUOTA_EXCEEDED',
  'LIMIT_REACHED',
  'LAYOUT_CONFLICT',
  /** LR-71: the pane's draft changed elsewhere (another tab, an agent) since the editor loaded it. */
  'DRAFT_CONFLICT',
  'LAYOUT_INVALID',
  'PANE_IN_USE',
  'SECRET_IN_USE',
  'INVITE_REQUIRED',
  'MAGIC_LINK_INVALID',
  'PROXY_URL_INVALID',
  'PROXY_HOST_NOT_ALLOWED',
  'PROXY_SECRET_UNKNOWN_SLOT',
  'PROXY_SECRET_NOT_BOUND',
  'PROXY_SECRET_HOST_MISMATCH',
  /** LR-64: a secret in the address or body without its owner's leave, or in two headers. */
  'PROXY_SECRET_PLACEMENT',
  'PROXY_BLOCKED_ADDRESS',
  'PROXY_DNS_FAILED',
  'PROXY_TIMEOUT',
  'PROXY_RESPONSE_TOO_LARGE',
  'PROXY_REQUEST_TOO_LARGE',
  'PROXY_UPSTREAM_ERROR',
  'EGRESS_UNAVAILABLE',
  'KMS_UNAVAILABLE',
  'BILLING_UNAVAILABLE',
  'ALREADY_SUBSCRIBED',
  'PLAN_CHANGE_UNAVAILABLE',
  /** LR-67: the database didn't answer in time; try again in a few seconds. */
  'SERVICE_BUSY',
  /**
   * LR-88: the frame host refused a storage write because the pane's last read of that key (or
   * of its key list) failed, so the pane can't save over data it never saw.
   */
  'STORAGE_NOT_LOADED',
  /**
   * LR-51: a Marketplace copy whose listing Dotpane removed; it doesn't run until its buyer
   * chooses to keep it (POST /panes/:id/keep).
   */
  'PANE_HELD',
  'INTERNAL',
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
export const ErrorCode = Object.fromEntries(ERROR_CODES.map((c) => [c, c])) as {
  readonly [K in ErrorCode]: K;
};

/** RFC 9457 problem+json body (TDD §5.1). */
export const ProblemSchema = z.strictObject({
  type: z.string(),
  title: z.string(),
  status: z.int().min(400).max(599),
  code: ErrorCodeSchema,
  detail: z.string().optional(),
  requestId: z.string(),
  errors: z
    .array(z.strictObject({ file: z.string().optional(), path: z.string(), message: z.string() }))
    .optional(),
  /** PANE_IN_USE (FR-04.8): the canvases that use the pane. */
  canvases: z.array(z.strictObject({ id: z.uuid(), name: z.string() })).optional(),
  /** SECRET_IN_USE (FR-08.4): the panes, on which canvases, that would stop working. */
  usages: z
    .array(z.strictObject({ paneName: z.string(), canvasId: z.uuid(), canvasName: z.string() }))
    .optional(),
});
export type Problem = z.infer<typeof ProblemSchema>;
