import type { User } from '@dotpane/db';

export interface AuthContext {
  user: User;
  sessionId: string;
}

/**
 * Set by AuthGuard on the MCP route only, from a bearer token (FR-14, SEC-21, SEC-25): a personal
 * access token, or an OAuth access token (then `id` is its grant and `name` the client's).
 */
export interface McpAuthContext {
  user: User;
  token: { id: string; name: string; scope: 'read' | 'build'; kind: 'personal' | 'oauth' };
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by AuthGuard on authenticated routes. */
    auth?: AuthContext;
    /** Set by AuthGuard on the MCP route instead of `auth`; a session never sets it. */
    mcpAuth?: McpAuthContext;
    /** Resolved client IP (OQ-08). */
    clientIp: string | null;
  }
}
