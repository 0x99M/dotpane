// @vitest-environment happy-dom
// LR-74: the page an emailed sign-in link opens signs in only on a click, naming the account.
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { meBody, problem, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { forgetCapturedToken, LinkConfirm, tokenFromHash } from './LinkConfirm.tsx';

setupDom();

/** 43 characters of the link alphabet; low entropy, so no secret scanner reads it as a key. */
const TOKEN = 'link-token-'.padEnd(43, 'x');
const PEEK = 'POST /api/v1/auth/magic-link/peek';
const VERIFY = 'POST /api/v1/auth/magic-link/verify';
const signedOut = { 'GET /api/v1/me': { status: 401, body: problem(401, 'UNAUTHENTICATED') } };

function openAt(hash: string) {
  forgetCapturedToken();
  window.history.replaceState(null, '', `/sign-in/link${hash}`);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('TC-AU-037 the sign-in link page (LR-74)', () => {
  it('reads only a token-shaped fragment', () => {
    expect(tokenFromHash(`#${TOKEN}`)).toBe(TOKEN);
    for (const bad of ['', '#', '#abc', `#${TOKEN}x`, `#${TOKEN.slice(1)}!`, `#token=${TOKEN}`])
      expect(tokenFromHash(bad), bad).toBeUndefined();
  });

  it('names the account, does nothing until the click, then signs in with a POST', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    openAt(`#${TOKEN}`);
    const calls = stubApi({
      ...signedOut,
      [PEEK]: { status: 200, body: { email: 'you@example.com' } },
      [VERIFY]: { status: 200, body: {} },
    });
    renderApp(<LinkConfirm />);
    const button = await screen.findByRole('button', { name: 'Sign in as you@example.com' });
    expect(calls.some((c) => c.url.endsWith('/verify'))).toBe(false);
    expect(window.location.hash).toBe('');
    await userEvent.click(button);
    await vi.waitFor(() => {
      expect(assign).toHaveBeenCalledWith('/');
    });
    const verify = calls.find((c) => `${c.method} ${c.url}` === VERIFY);
    expect(verify?.body).toEqual({ token: TOKEN });
    expect(verify?.headers['X-Dotpane-Client'] ?? verify?.headers['x-dotpane-client']).toBe('web');
  });

  it('TC-RF-020 a new account sees whose invite it is and can say it isn’t theirs (LR-36)', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    for (const decline of [false, true]) {
      openAt(`#${TOKEN}`);
      const calls = stubApi({
        ...signedOut,
        [PEEK]: { status: 200, body: { email: 'you@example.com', invitedBy: 'b•••@example.com' } },
        [VERIFY]: { status: 200, body: {} },
      });
      const { unmount } = renderApp(<LinkConfirm />);
      expect(await screen.findByText('b•••@example.com')).toBeTruthy();
      if (decline) await userEvent.click(screen.getByLabelText('Not invited by them'));
      await userEvent.click(screen.getByRole('button', { name: 'Sign in as you@example.com' }));
      await vi.waitFor(() => {
        expect(calls.some((c) => `${c.method} ${c.url}` === VERIFY)).toBe(true);
      });
      const verify = calls.find((c) => `${c.method} ${c.url}` === VERIFY);
      expect(verify?.body).toEqual(decline ? { token: TOKEN, invite: false } : { token: TOKEN });
      unmount();
    }
    expect(assign).toHaveBeenCalledTimes(2);
  });

  it('says when the browser is signed in to another account', async () => {
    openAt(`#${TOKEN}`);
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      [PEEK]: { status: 200, body: { email: 'you@example.com' } },
    });
    renderApp(<LinkConfirm />);
    expect(await screen.findByText('ada@example.com')).toBeTruthy();
    expect(screen.getByText(/signs that account out/)).toBeTruthy();
  });

  it('an expired, used or missing link says so and offers sign-in again', async () => {
    for (const [hash, reply] of [
      [`#${TOKEN}`, { status: 400, body: problem(400, 'MAGIC_LINK_INVALID') }],
      ['', undefined],
    ] as const) {
      openAt(hash);
      stubApi({ ...signedOut, ...(reply === undefined ? {} : { [PEEK]: reply }) });
      const view = renderApp(<LinkConfirm />);
      expect((await screen.findByRole('alert')).textContent).toContain(
        'expired or was already used',
      );
      expect(screen.queryByRole('button')).toBeNull();
      view.unmount();
    }
  });
});
