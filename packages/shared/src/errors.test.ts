import { describe, expect, it } from 'vitest';

import { ERROR_CODES, ErrorCode, ErrorCodeSchema } from './errors.ts';
import { jsonByteLength, utf8ByteLength } from './json.ts';

describe('ErrorCode (TDD §5.3)', () => {
  it('contains every code listed in TDD §5.3', () => {
    const tdd =
      `UNAUTHENTICATED FORBIDDEN NOT_FOUND VALIDATION_FAILED CSRF_REJECTED RATE_LIMITED QUOTA_EXCEEDED LIMIT_REACHED
      LAYOUT_CONFLICT LAYOUT_INVALID PANE_IN_USE SECRET_IN_USE INVITE_REQUIRED MAGIC_LINK_INVALID PROXY_URL_INVALID
      PROXY_HOST_NOT_ALLOWED PROXY_SECRET_UNKNOWN_SLOT PROXY_SECRET_NOT_BOUND PROXY_SECRET_HOST_MISMATCH PROXY_BLOCKED_ADDRESS
      PROXY_DNS_FAILED PROXY_TIMEOUT PROXY_RESPONSE_TOO_LARGE PROXY_REQUEST_TOO_LARGE PROXY_UPSTREAM_ERROR EGRESS_UNAVAILABLE
      KMS_UNAVAILABLE`.split(/\s+/);
    expect(ERROR_CODES).toEqual(expect.arrayContaining(tdd));
  });

  it('exposes a constant map and a schema', () => {
    expect(ErrorCode.NOT_FOUND).toBe('NOT_FOUND');
    expect(ErrorCodeSchema.safeParse('NOPE').success).toBe(false);
  });
});

describe('byte lengths (UTF-8)', () => {
  it('counts UTF-8 bytes of text and of JSON serialisations', () => {
    expect(utf8ByteLength('é')).toBe(2);
    expect(jsonByteLength({ a: 'é' })).toBe(10); // {"a":"é"}
    expect(jsonByteLength(undefined)).toBe(0);
  });
});
