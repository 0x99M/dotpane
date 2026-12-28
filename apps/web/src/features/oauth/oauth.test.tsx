// @vitest-environment happy-dom
// TC-MCP-013: the OAuth consent page and coming back to it after sign-in (FR-14.6, SEC-25).
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { problem, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { ConsentView } from './ConsentView.tsx';
import { isAuthorizeAddress, rememberAuthorize, takeAuthorizeReturn } from './oauth-return.ts';

const nav = vi.hoisted(() => ({
  search: new URLSearchParams(),
  leaveFor: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => nav.search,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/oauth/authorize',
}));
vi.mock('../../lib/session.ts', () => ({ leaveFor: nav.leaveFor, leaveForSignIn: vi.fn() }));

setupDom();
beforeEach(() => {
  nav.leaveFor.mockReset();
  localStorage.clear();
});

const PARAMS = {
  response_type: 'code',
  client_id: 'dpc_abc',
  redirect_uri: 'https://claude.example/cb',
  code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  code_challenge_method: 'S256',
  state: 'xyz',
  scope: 'mcp:read mcp:build',
};
const ASK = `GET /api/v1/oauth/authorize/request?${new URLSearchParams(PARAMS).toString()}`;
const shown = (over: Record<string, unknown> = {}) => ({
  status: 200,
  body: {
    redirect: null,
    client: { name: 'Claude', redirectHost: 'claude.example' },
    maxAccess: 'build',
    onMax: true,
    ...over,
  },
});

describe('TC-MCP-013 the consent page', () => {
  it('names the app and where it goes back to; Allow sends the choice and leaves for the app', async () => {
    nav.search = new URLSearchParams(PARAMS);
    const calls = stubApi({
      [ASK]: shown(),
      'POST /api/v1/oauth/authorize': {
        status: 200,
        body: { redirect: 'https://claude.example/cb?code=dp_oac_x&state=xyz' },
      },
    });
    renderApp(<ConsentView />);
    expect(
      await screen.findByRole('heading', { name: 'Let Claude use your Dotpane?' }),
    ).toBeTruthy();
    expect(document.body.textContent).toContain('After you choose, you go back to claude.example.');
    // LR-61: the app's name is its own claim; looking only is chosen until the person picks more.
    expect(document.body.textContent).toContain(
      'Dotpane hasn’t checked this app. “Claude” is the name it gave itself. It lives at claude.example. Allow it only if you started this yourself.',
    );
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /^Look only/u }).checked).toBe(true);
    await userEvent.click(screen.getByRole('radio', { name: /^Look and build/u }));
    expect(document.body.textContent).toContain('Make canvases and panes');
    await userEvent.click(screen.getByRole('radio', { name: /^Look only/u }));
    expect(document.body.textContent).not.toContain('Make canvases and panes');
    // What it never can, and where to end it; the page's own words say neither "MCP" nor "secret".
    expect(screen.getByRole('heading', { name: 'It never can' })).toBeTruthy();
    expect(document.body.textContent).toContain(
      'until you disconnect it in Settings, under AI agents',
    );
    expect(document.body.textContent).not.toMatch(/MCP|secret/iu);
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() => {
      expect(nav.leaveFor).toHaveBeenCalledWith(
        'https://claude.example/cb?code=dp_oac_x&state=xyz',
      );
    });
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      params: PARAMS,
      decision: 'allow',
      access: 'read',
    });
    expect(takeAuthorizeReturn()).toBeUndefined(); // forgotten once answered
  });

  it('without Max Allow is off and the plans are linked; Don’t allow still answers the app', async () => {
    nav.search = new URLSearchParams(PARAMS);
    const calls = stubApi({
      [ASK]: shown({ onMax: false, maxAccess: 'read' }),
      'POST /api/v1/oauth/authorize': {
        status: 200,
        body: { redirect: 'https://claude.example/cb?error=access_denied' },
      },
    });
    renderApp(<ConsentView />);
    const allow = await screen.findByRole('button', { name: 'Allow' });
    expect(allow.hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('link', { name: 'See the plans' }).getAttribute('href')).toBe(
      '/account/plan',
    );
    const build = screen.getByRole<HTMLInputElement>('radio', { name: /^Look and build/u });
    expect(build.disabled).toBe(true);
    expect(build.closest('label')?.textContent).toContain('The app asked to look only.');
    await userEvent.click(screen.getByRole('button', { name: 'Don’t allow' }));
    await waitFor(() => {
      expect(nav.leaveFor).toHaveBeenCalledWith('https://claude.example/cb?error=access_denied');
    });
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ decision: 'deny' });
  });

  it('a request the api sends back goes back only on a click (LR-60); an unknown app is an error page', async () => {
    nav.search = new URLSearchParams(PARAMS);
    stubApi({
      [ASK]: { status: 200, body: { redirect: 'https://claude.example/cb?error=invalid_scope' } },
    });
    const first = renderApp(<ConsentView />);
    await screen.findByRole('heading', { name: 'This request can’t be completed' });
    expect(nav.leaveFor).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Back to claude.example' }));
    expect(nav.leaveFor).toHaveBeenCalledWith('https://claude.example/cb?error=invalid_scope');
    first.unmount();

    stubApi({
      [ASK]: {
        status: 400,
        body: problem(400, 'VALIDATION_FAILED', 'This app isn’t registered with Dotpane.'),
      },
    });
    renderApp(<ConsentView />);
    await screen.findByRole('heading', { name: 'This link can’t be used' });
    expect(screen.getByText(/isn’t registered with Dotpane/)).toBeTruthy();
  });
});

describe('TC-MCP-013 coming back after sign-in', () => {
  it('only a same-origin consent address, once, within 15 minutes', () => {
    expect(isAuthorizeAddress('/oauth/authorize?client_id=x')).toBe(true);
    for (const bad of [
      'https://evil.example/oauth/authorize?x',
      '//evil.example/oauth/authorize?x',
      '/oauth/authorize',
      '/c/123',
      '/oauth/authorize?x\\@evil',
    ])
      expect(isAuthorizeAddress(bad), bad).toBe(false);
    const now = 1_000_000;
    rememberAuthorize('/oauth/authorize?client_id=x', now);
    expect(takeAuthorizeReturn(now + 60_000)).toBe('/oauth/authorize?client_id=x');
    expect(takeAuthorizeReturn(now + 60_000)).toBeUndefined(); // once
    rememberAuthorize('/oauth/authorize?client_id=x', now);
    expect(takeAuthorizeReturn(now + 16 * 60_000)).toBeUndefined(); // too old
    rememberAuthorize('https://evil.example/oauth/authorize?x', now);
    expect(takeAuthorizeReturn(now)).toBeUndefined(); // never stored
    localStorage.setItem('dp:oauth-return', JSON.stringify({ href: '//evil.example/x', at: now }));
    expect(takeAuthorizeReturn(now)).toBeUndefined(); // planted: refused
  });
});
