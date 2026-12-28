// DashError (TDD §6.5): platform failures carry an ErrorCode; upstream HTTP errors are not errors.

export class DashErrorImpl extends Error implements DashError {
  override readonly name = 'DashError' as const;
  readonly code: DashErrorCode;
  constructor(code: DashErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export const dashError = (code: DashErrorCode, message: string): DashError =>
  new DashErrorImpl(code, message);

/** Error-shaped, from any realm (`instanceof Error` fails across realms). */
export function isErrorLike(
  value: unknown,
): value is { name: string; message: string; stack?: unknown } {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { name?: unknown; message?: unknown };
  return typeof v.name === 'string' && typeof v.message === 'string';
}
