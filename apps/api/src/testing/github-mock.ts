// A stand-in for github.com and api.github.com (OQ-50): replaces global fetch, which
// oauth-client.ts and GithubService call. Records every request so tests can assert that none was made.
import { vi } from 'vitest';

export interface GithubAccount {
  id: number;
  primaryEmail: string;
  verified?: boolean;
  name?: string;
  extraEmails?: { email: string; verified: boolean }[];
}

export interface GithubMock {
  account: GithubAccount | undefined;
  calls: { url: string; body: string }[];
  tokenStatus: number;
  /** GitHub's answer to a bad code: HTTP 200 with this `error`. */
  tokenError: string | undefined;
  userStatus: number;
  restore(): void;
}

export function mockGithub(): GithubMock {
  const state: GithubMock = {
    account: undefined,
    calls: [],
    tokenStatus: 200,
    tokenError: undefined,
    userStatus: 200,
    restore: () => {
      vi.unstubAllGlobals();
    },
  };
  const fake = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : new Request(input, init);
    const body = request.method === 'POST' ? await request.text() : '';
    state.calls.push({ url: request.url, body });
    const account = state.account;
    if (request.url === 'https://github.com/login/oauth/access_token') {
      if (state.tokenStatus !== 200)
        return Response.json({ error: 'bad_verification_code' }, { status: state.tokenStatus });
      if (state.tokenError !== undefined) return Response.json({ error: state.tokenError });
      return Response.json({
        access_token: 'gho_mock_access',
        token_type: 'bearer',
        scope: 'read:user,user:email',
      });
    }
    if (account === undefined) return new Response('not found', { status: 404 });
    if (request.url === 'https://api.github.com/user') {
      if (state.userStatus !== 200) return new Response('{}', { status: state.userStatus });
      return Response.json({
        id: account.id,
        login: `user${String(account.id)}`,
        name: account.name ?? null,
        avatar_url: `https://avatars.githubusercontent.com/u/${String(account.id)}`,
      });
    }
    if (request.url === 'https://api.github.com/user/emails') {
      return Response.json([
        ...(account.extraEmails ?? []).map((e) => ({ ...e, primary: false })),
        { email: account.primaryEmail, primary: true, verified: account.verified ?? true },
      ]);
    }
    return new Response('not found', { status: 404 });
  };
  vi.stubGlobal('fetch', fake);
  return state;
}
