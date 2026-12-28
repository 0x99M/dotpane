// @vitest-environment happy-dom
// Account (UI-BASIC §3.7): email, sign-in methods, sign out, delete with typed email (FR-01.5).
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { meBody, problem, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { AccountSection, AccountView, confirmsEmail } from './AccountView.tsx';
import { SettingsShell } from './SettingsShell.tsx';

const session = vi.hoisted(() => ({ leaveForSignIn: vi.fn(), leaveFor: vi.fn() }));
vi.mock('../../lib/session.ts', () => session);
const leave = session.leaveForSignIn;

/** The Billing card's own call; its states are tested in billing.test.tsx. */
const BILLING_OFF = {
  'GET /api/v1/billing': {
    status: 200,
    body: { available: false, plan: 'none', subscription: null },
  },
  // The AI agents card's own call (FR-14); its states are tested in agents.test.tsx.
  'GET /api/v1/tokens': { status: 200, body: [] },
  // The Alerts card's own call (FR-19); its states are tested in alerts.test.tsx.
  'GET /api/v1/alerts': { status: 200, body: { email: false, alerts: [] } },
};

setupDom();
beforeEach(() => {
  leave.mockReset();
});

describe('confirmsEmail', () => {
  it('ignores case and surrounding spaces, nothing else', () => {
    expect(confirmsEmail(' ADA@example.com ', 'ada@example.com')).toBe(true);
    expect(confirmsEmail('ada@example.co', 'ada@example.com')).toBe(false);
    expect(confirmsEmail('', 'ada@example.com')).toBe(false);
  });
});

describe('Settings → Account', () => {
  it('shows the email and sign-in methods', async () => {
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody({ githubLinked: true }) },
      ...BILLING_OFF,
    });
    renderApp(<AccountSection />);
    expect(screen.getByLabelText('Loading account')).toBeTruthy();
    const account = await screen.findByRole('region', { name: 'Your account' });
    expect(within(account).getByText('ada@example.com')).toBeTruthy();
    expect(within(account).getByText('You sign in with this address')).toBeTruthy();
    expect(
      within(account).getByText('We email you a link and a 6-digit code each time'),
    ).toBeTruthy();
    expect(within(account).getByText('Linked')).toBeTruthy();
    // Deleting is a quiet link on a row of its own, not a red box.
    const gone = screen.getByRole('region', { name: 'Delete account' });
    expect(within(gone).getByRole('button', { name: 'Delete account…' }).className).toContain(
      'text-danger',
    );
  });

  it('GitHub not linked', async () => {
    stubApi({ 'GET /api/v1/me': { status: 200, body: meBody() }, ...BILLING_OFF });
    renderApp(<AccountSection />);
    expect(await screen.findByText('Not linked')).toBeTruthy();
  });

  it('signs out', async () => {
    const calls = stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      ...BILLING_OFF,
      'POST /api/v1/auth/logout': { status: 204 },
    });
    renderApp(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(leave).toHaveBeenCalledOnce();
    });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toContain('POST /api/v1/auth/logout');
  });

  it('a failed sign out says so', async () => {
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      ...BILLING_OFF,
      'POST /api/v1/auth/logout': { status: 500, body: problem(500, 'INTERNAL') },
    });
    renderApp(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong on our side. Try again.',
    );
    expect(leave).not.toHaveBeenCalled();
  });

  it('delete stays disabled until the email is typed, then deletes and leaves', async () => {
    const calls = stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      ...BILLING_OFF,
      'DELETE /api/v1/me': { status: 204 },
    });
    renderApp(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete account…' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete your account?' });
    // TC-MK-041 (OQ-129): what is lost is said in the danger colour.
    expect(
      within(dialog)
        .getByText("Everything in your account is deleted immediately and can't be recovered.")
        .classList.contains('text-danger'),
    ).toBe(true);
    const confirm = within(dialog).getByRole('button', { name: 'Delete account' });
    expect(confirm).toHaveProperty('disabled', true);
    const input = within(dialog).getByLabelText('Type ada@example.com to confirm');
    await userEvent.type(input, 'ada@example.co');
    expect(confirm).toHaveProperty('disabled', true);
    await userEvent.type(input, 'm');
    expect(confirm).toHaveProperty('disabled', false);
    await userEvent.click(confirm);
    await waitFor(() => {
      expect(leave).toHaveBeenCalledOnce();
    });
    const del = calls.find((c) => c.method === 'DELETE');
    expect(del?.body).toEqual({ confirm: 'ada@example.com' });
  });

  it('delete errors show in the dialog; cancel clears it', async () => {
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      ...BILLING_OFF,
      'DELETE /api/v1/me': {
        status: 400,
        body: problem(400, 'VALIDATION_FAILED', 'Type your email address to confirm.'),
      },
    });
    renderApp(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete account…' }));
    let dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'ada@example.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete account' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Type your email address to confirm.',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Delete account…' }));
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole<HTMLInputElement>('textbox').value).toBe('');
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('a failed load can be retried', async () => {
    let fail = true;
    stubApi({
      'GET /api/v1/me': () =>
        fail ? { status: 500, body: problem(500, 'INTERNAL') } : { status: 200, body: meBody() },
    });
    renderApp(<AccountSection />);
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load this");
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('ada@example.com')).toBeTruthy();
  });

  it('TC-SET-001 Settings lists its sections, each with where things stand; Max sections are marked', async () => {
    stubApi({ 'GET /api/v1/me': { status: 200, body: meBody() }, ...BILLING_OFF });
    renderApp(<AccountView />);
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeTruthy();
    const nav = within(screen.getByRole('navigation', { name: 'Settings' }));
    expect(nav.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/account/details',
      '/account/plan',
      '/account/alerts',
      '/account/agents',
      '/account/groups',
    ]);
    // The lines a phone's list shows under each section.
    await waitFor(() => {
      expect(nav.getByRole('link', { name: /^Account/u }).textContent).toContain('ada@example.com');
    });
    expect(nav.getByRole('link', { name: /^Plan and billing/u }).textContent).toContain(
      'Pro · 42 of 100,000 calls this month',
    );
    // Pro has no agents or groups: both say where they are.
    for (const name of [/^AI agents/u, /^People and groups/u]) {
      const link = nav.getByRole('link', { name });
      expect(link.textContent).toContain('On the Max plan');
      expect(within(link).getByText('Max')).toBeTruthy();
    }
    // Beside the list (from 1024px): the Account section.
    expect(await screen.findByRole('region', { name: 'Your account' })).toBeTruthy();
  });

  it('TC-SET-001 a section marks itself in the list, shows new alerts, and has a way back on a phone', async () => {
    stubApi({ 'GET /api/v1/me': { status: 200, body: meBody({ plan: 'max' }) } });
    renderApp(
      <SettingsShell section="alerts" newAlerts={2}>
        <p>the section</p>
      </SettingsShell>,
    );
    const nav = within(screen.getByRole('navigation', { name: 'Settings' }));
    const alerts = nav.getByRole('link', { name: /^Alerts/u });
    expect(alerts.getAttribute('aria-current')).toBe('page');
    expect(alerts.textContent).toContain('2 new');
    expect(nav.getByRole('link', { name: /^Account/u }).getAttribute('aria-current')).toBeNull();
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/account');
    expect(screen.getByText('the section')).toBeTruthy();
    // On Max nothing is marked as elsewhere.
    await nav.findByText(/^Max · /u);
    expect(nav.queryByText('On the Max plan')).toBeNull();
  });
});
