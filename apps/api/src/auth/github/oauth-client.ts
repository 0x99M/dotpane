// OAuth 2.0 Authorization Code + PKCE (RFC 6749 §4.1, RFC 7636 S256) for GitHub sign-in
// (TDD §12, FR-01.2). Replaces the deprecated `arctic` package (SECURITY-REVIEW §2.7): GitHub is
// the only provider, so the client is the two requests below and nothing else.
// https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps
import { sha256Hex } from '@dotpane/crypto';
import * as z from 'zod';

export interface OAuthClientConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** Thrown for every failed exchange. Carries no provider text: it can echo the request. */
export class OAuthExchangeError extends Error {
  override readonly name = 'OAuthExchangeError';
  readonly reason: 'network' | 'status' | 'body' | 'provider_error';
  constructor(reason: OAuthExchangeError['reason']) {
    super(`token exchange failed (${reason})`);
    this.reason = reason;
  }
}

const TOKEN_TIMEOUT_MS = 10_000;
const MAX_TOKEN_RESPONSE_BYTES = 16 * 1024;

// GitHub answers a refused code with HTTP 200 and `{ error, error_description }`, so a 200 is
// only a success when it carries a bearer access token.
const TokenResponseSchema = z.object({
  access_token: z.string().min(1).max(1024),
  token_type: z.string().regex(/^bearer$/i),
});

export function s256Challenge(verifier: string): string {
  return Buffer.from(sha256Hex(verifier), 'hex').toString('base64url');
}

export function authorizationUrl(
  endpoint: string,
  client: OAuthClientConfig,
  p: { state: string; verifier: string; scopes: readonly string[] },
): URL {
  const url = new URL(endpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', client.clientId);
  url.searchParams.set('redirect_uri', client.redirectUri);
  url.searchParams.set('state', p.state);
  url.searchParams.set('scope', p.scopes.join(' '));
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('code_challenge', s256Challenge(p.verifier));
  return url;
}

/** Exchanges an authorization code for an access token; throws OAuthExchangeError otherwise. */
export async function exchangeCode(
  endpoint: string,
  client: OAuthClientConfig,
  p: { code: string; verifier: string },
): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: p.code,
    redirect_uri: client.redirectUri,
    code_verifier: p.verifier,
    client_id: client.clientId,
    client_secret: client.clientSecret,
  });
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        'user-agent': 'dotpane',
      },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
  } catch {
    throw new OAuthExchangeError('network');
  }
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new OAuthExchangeError('status');
  }
  let text: string;
  try {
    text = await res.text();
  } catch {
    throw new OAuthExchangeError('network');
  }
  if (Buffer.byteLength(text) > MAX_TOKEN_RESPONSE_BYTES) throw new OAuthExchangeError('body');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new OAuthExchangeError('body');
  }
  if (typeof json === 'object' && json !== null && 'error' in json)
    throw new OAuthExchangeError('provider_error');
  const parsed = TokenResponseSchema.safeParse(json);
  if (!parsed.success) throw new OAuthExchangeError('body');
  return parsed.data.access_token;
}
