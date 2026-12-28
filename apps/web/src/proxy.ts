// Next.js proxy (formerly "middleware"): runs before every route except Next's static assets.
// The logic is in server/proxy-handler.ts.
import { randomToken } from '@dotpane/crypto';
import type { NextRequest, NextResponse } from 'next/server';

import { config as webConfig } from './config.ts';
import { handleRequest } from './server/proxy-handler.ts';

export function proxy(request: NextRequest): NextResponse {
  // 16 random bytes = 128 bits, base64url (valid CSP nonce characters).
  return handleRequest(request, webConfig(), randomToken(16));
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
