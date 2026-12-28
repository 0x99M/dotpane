import { randomToken } from '@dotpane/crypto';

const SAFE_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** Accept a well-formed incoming `x-request-id`, else generate one (TDD §5.1). */
export function requestId(header: string | string[] | undefined): string {
  return typeof header === 'string' && SAFE_ID.test(header) ? header : randomToken(16);
}
