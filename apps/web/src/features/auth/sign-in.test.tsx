// @vitest-environment happy-dom
// Sign in (UI-BASIC §3.1): magic link and GitHub; the error states from the auth redirects.
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { problem, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { SIGN_IN_ERRORS, signInErrorMessage } from './messages.ts';
import { SignInForm } from './SignInForm.tsx';

setupDom();

describe('sign-in error messages', () => {
  it('maps every api redirect error and falls back for unknown ones', () => {
    expect(signInErrorMessage('invite_required')).toBe(
      'Dotpane is invite-only right now. Ask for an invite.',
    );
    for (const code of ['link_invalid', 'oauth_failed', 'github_email_unverified'])
      expect(signInErrorMessage(code)).toBe(SIGN_IN_ERRORS[code]);
    expect(signInErrorMessage('<script>')).toBe("Sign-in didn't work. Try again.");
    expect(signInErrorMessage('toString')).toBe("Sign-in didn't work. Try again.");
    expect(signInErrorMessage('')).toBeUndefined();
    expect(signInErrorMessage(undefined)).toBeUndefined();
  });
});

describe('SignInForm', () => {
  it('TC-AU-041 links the Terms and the Privacy Policy under the button', () => {
    stubApi({});
    renderApp(<SignInForm />);
    expect(screen.getByRole('link', { name: 'Terms' }).getAttribute('href')).toBe(
      'https://dotpane.com/terms',
    );
    expect(screen.getByRole('link', { name: 'Privacy Policy' }).getAttribute('href')).toBe(
      'https://dotpane.com/privacy',
    );
  });

  it('TC-AU-036 remembers the page that asked for sign-in, and only an app page', () => {
    stubApi({});
    localStorage.clear();
    const first = renderApp(<SignInForm next="/c/123" />);
    expect(JSON.parse(localStorage.getItem('dp:return-to') ?? '{}')).toMatchObject({
      path: '/c/123',
    });
    first.unmount();
    localStorage.clear();
    renderApp(<SignInForm next="https://evil.example/c/1" />);
    expect(localStorage.getItem('dp:return-to')).toBeNull();
  });

  it('emails a link and says the link and the code work for 15 minutes', async () => {
    const calls = stubApi({ 'POST /api/v1/auth/magic-link': { status: 202, body: {} } });
    renderApp(<SignInForm />);
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.type(screen.getByLabelText('Email'), ' ada@example.com ');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain(
      'Check your inbox. The link and the code work for 15 minutes.',
    );
    // OQ-135: a mailbox new to Dotpane may file the email as junk.
    expect(screen.getByText('Not there in a minute? Look in Junk or Spam.')).toBeTruthy();
    // The page also asks which sign-in methods are on; the email request is the POST.
    const call = calls.find((c) => c.method === 'POST');
    expect(call?.body).toEqual({ email: 'ada@example.com' });
    expect(call?.headers['x-dotpane-client']).toBe('web');
    expect(call?.headers['content-type']).toBe('application/json');

    await userEvent.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(screen.getByLabelText('Email')).toBeTruthy();
  });

  it('TC-AU-048 signs in with the code from the email, spaces allowed; a wrong one says so (OQ-115)', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    let tries = 0;
    const calls = stubApi({
      'POST /api/v1/auth/magic-link': { status: 202, body: {} },
      'POST /api/v1/auth/magic-link/code': () => {
        tries += 1;
        return tries === 1
          ? { status: 400, body: problem(400, 'MAGIC_LINK_INVALID') }
          : { status: 200, body: {} };
      },
    });
    renderApp(<SignInForm />);
    await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    const box = await screen.findByLabelText('Code from the email');
    const go = screen.getByRole('button', { name: 'Sign in with the code' });
    expect((go as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(box, '000 000');
    await userEvent.click(go);
    expect(await screen.findByText(/That code isn’t right, or it has expired/u)).toBeTruthy();
    await userEvent.clear(box);
    await userEvent.type(box, '123 456');
    await userEvent.click(go);
    await vi.waitFor(() => {
      expect(assign).toHaveBeenCalledWith('/');
    });
    const sent = calls.filter((c) => c.url.endsWith('/magic-link/code')).map((c) => c.body);
    expect(sent).toEqual([
      { email: 'ada@example.com', code: '000000' },
      { email: 'ada@example.com', code: '123456' },
    ]);
    assign.mockRestore();
  });

  it('rate limited', async () => {
    stubApi({
      'POST /api/v1/auth/magic-link': { status: 429, body: problem(429, 'RATE_LIMITED') },
    });
    renderApp(<SignInForm />);
    await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Too many sign-in emails. Wait a few minutes and try again.',
    );
    expect(screen.getByLabelText('Email').getAttribute('aria-invalid')).toBe('true');
  });

  it('an address the api rejects, and other failures', async () => {
    let reply = { status: 400, body: problem(400, 'VALIDATION_FAILED') };
    stubApi({ 'POST /api/v1/auth/magic-link': () => reply });
    renderApp(<SignInForm />);
    await userEvent.type(screen.getByLabelText('Email'), 'a@b.c');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Enter a valid email address.');
    reply = { status: 503, body: problem(503, 'INTERNAL', 'Mail is down.') };
    await userEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    expect((await screen.findByText('Mail is down.')).getAttribute('role')).toBe('alert');
  });

  it('shows the invite-required error from the GitHub callback', () => {
    stubApi({});
    renderApp(<SignInForm error="invite_required" />);
    expect(screen.getByRole('alert').textContent).toBe(
      'Dotpane is invite-only right now. Ask for an invite.',
    );
  });

  it('"Continue with GitHub" is a link to the api OAuth start (a navigation, not a fetch)', async () => {
    stubApi({ 'GET /api/v1/auth/providers': { status: 200, body: { github: true } } });
    renderApp(<SignInForm />);
    expect(
      (await screen.findByRole('link', { name: 'Continue with GitHub' })).getAttribute('href'),
    ).toBe('/api/v1/auth/github/start');
    expect(screen.getByText('or')).toBeTruthy();
  });

  it('no GitHub button while GitHub is off, or when the api cannot say (OQ-85)', async () => {
    for (const reply of [
      { status: 200, body: { github: false } },
      { status: 503, body: problem(503, 'INTERNAL') },
    ]) {
      const calls = stubApi({ 'GET /api/v1/auth/providers': reply });
      const { unmount } = renderApp(<SignInForm />);
      await vi.waitFor(() => {
        expect(calls.some((c) => c.url.endsWith('/api/v1/auth/providers'))).toBe(true);
      });
      expect(screen.queryByRole('link', { name: 'Continue with GitHub' })).toBeNull();
      expect(screen.queryByText('or')).toBeNull();
      expect(screen.getByRole('button', { name: 'Email me a link' })).toBeTruthy();
      unmount();
    }
  });
});
