import { SetMetadata } from '@nestjs/common';

export const PUBLIC_ROUTE = 'dotpane:public';
/** Marks a handler or controller as reachable without a session (auth and health only). */
export const Public = () => SetMetadata(PUBLIC_ROUTE, true);

export const BEARER_ROUTE = 'dotpane:bearer';
/**
 * Marks the MCP route (FR-14, SEC-21): AuthGuard authenticates it with a bearer access token
 * instead of the session cookie, and a cookie alone is refused.
 */
export const BearerAuth = () => SetMetadata(BEARER_ROUTE, true);
