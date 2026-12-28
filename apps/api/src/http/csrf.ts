// SEC-13 (TDD §5.1): every non-GET request needs Content-Type: application/json, the header
// X-Dotpane-Client: web, and Origin equal to APP_ORIGIN. Checked in a Fastify onRequest hook, so
// it runs for every route (and unknown paths) before body parsing, auth or any handler.
import { AUTH } from '@dotpane/shared';

const SAFE_METHODS = new Set(['GET', 'HEAD']);

export function csrfAllowed(
  method: string,
  headers: Readonly<Record<string, string | string[] | undefined>>,
  appOrigin: string,
): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return true;
  const contentType = headers['content-type'];
  const client = headers[AUTH.clientHeader];
  const origin = headers['origin'];
  if (typeof contentType !== 'string' || typeof client !== 'string' || typeof origin !== 'string')
    return false;
  const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase();
  return (
    mediaType === 'application/json' && client === AUTH.clientHeaderValue && origin === appOrigin
  );
}

/**
 * The MCP route instead (FR-14, SEC-23): agents are not browsers, so a request with any Origin
 * header came from a web page and is refused (this also stops DNS-rebinding, as the MCP transport
 * requires). A POST must be JSON. The bearer token is checked after this, by AuthGuard.
 */
export function mcpRequestAllowed(
  method: string,
  headers: Readonly<Record<string, string | string[] | undefined>>,
): boolean {
  if (headers['origin'] !== undefined) return false;
  if (SAFE_METHODS.has(method.toUpperCase())) return true;
  const contentType = headers['content-type'];
  if (typeof contentType !== 'string') return false;
  return contentType.split(';', 1)[0]?.trim().toLowerCase() === 'application/json';
}
