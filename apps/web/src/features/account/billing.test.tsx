// @vitest-environment happy-dom
// Billing on the Account page (FR-12, OQ-83, OQ-87): every state Paddle can report, subscribing
// to Pro or Max, switching between them, and the customer portal. Subscribing and the portal leave
// the app for the URL the api returns.
import type { BillingResponse } from '@dotpane/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { last, problem, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { PlanSection, subscriptionText } from './PlanSection.tsx';

const session = vi.hoisted(() => ({ leaveForSignIn: vi.fn(), leaveFor: vi.fn() }));
vi.mock('../../lib/session.ts', () => session);

setupDom();
beforeEach(() => {
  session.leaveFor.mockReset();
});

const ENDS = '2026-12-14T12:00:00.000Z';
const sub = (
  over: Partial<NonNullable<BillingResponse['subscription']>> = {},
): NonNullable<BillingResponse['subscription']> => ({
  status: 'active' as const,
  plan: 'pro' as const,
  period: 'month' as const,
  currentPeriodEndsAt: ENDS,
  cancelsAt: null,
  ...over,
});
const billing = (body: BillingResponse) => ({ 'GET /api/v1/billing': { status: 200, body } });

describe('subscriptionText', () => {
  it('describes each state in one sentence', () => {
    expect(subscriptionText(sub())).toBe('Dotpane Pro, billed monthly. Renews on Dec 14, 2026.');
    expect(subscriptionText(sub({ period: 'year' }))).toBe(
      'Dotpane Pro, billed yearly. Renews on Dec 14, 2026.',
    );
    expect(subscriptionText(sub({ cancelsAt: ENDS }))).toBe(
      'Pro until Dec 14, 2026. It won’t renew.',
    );
    expect(subscriptionText(sub({ status: 'trialing' }))).toBe(
      'Pro trial. The first payment is on Dec 14, 2026.',
    );
    expect(subscriptionText(sub({ status: 'past_due' }))).toMatch(/payment didn’t go through/);
    expect(subscriptionText(sub({ status: 'paused', currentPeriodEndsAt: null }))).toBe(
      'Your subscription is paused.',
    );
    expect(subscriptionText(sub({ status: 'canceled', currentPeriodEndsAt: null }))).toBe(
      'Your subscription has ended.',
    );
    expect(subscriptionText(sub({ plan: 'max', period: 'year' }))).toBe(
      'Dotpane Max, billed yearly. Renews on Dec 14, 2026.',
    );
    expect(subscriptionText(sub({ plan: 'max', cancelsAt: ENDS }))).toBe(
      'Max until Dec 14, 2026. It won’t renew.',
    );
    // A price the api doesn't know is shown as Pro, as the api counts it.
    expect(subscriptionText(sub({ plan: null }))).toBe(
      'Dotpane Pro, billed monthly. Renews on Dec 14, 2026.',
    );
  });
});

describe('Plan and billing', () => {
  it('TC-BIL-015 says payments are off and offers nothing to buy when the api has no Paddle', async () => {
    stubApi(billing({ available: false, plan: 'none', subscription: null }));
    renderApp(<PlanSection />);
    expect(await screen.findByRole('heading', { name: 'Your plan' })).toBeTruthy();
    expect(screen.getByText('Payments aren’t switched on yet.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('heading', { name: /plan$/u, level: 3 })).toBeNull();
  });

  it('TC-BIL-015 subscribing asks the api for a checkout and leaves for it', async () => {
    const calls = stubApi({
      ...billing({ available: true, plan: 'none', subscription: null }),
      'POST /api/v1/billing/checkout': {
        status: 200,
        body: { url: 'https://dotpane.com/checkout?txn=txn_01abc' },
      },
    });
    renderApp(<PlanSection />);
    // The three plans as equal cards: the same rows in the same order (OQ-116, screen 17).
    const pro = await screen.findByRole('region', { name: 'Pro' });
    const max = screen.getByRole('region', { name: 'Max' });
    const rows = (card: HTMLElement) =>
      within(card)
        .getAllByRole('term')
        .map((dt) => `${dt.textContent} ${dt.nextElementSibling?.textContent ?? ''}`);
    expect(rows(pro)).toEqual(['Canvases 20', 'Panes 100', 'Keys 50', 'Calls a month 100,000']);
    expect(rows(max).map((r) => r.split(' ')[0])).toEqual(rows(pro).map((r) => r.split(' ')[0]));
    expect(within(max).getByText(/the code of Gallery panes/)).toBeTruthy();
    // Monthly prices first; the switch shows a year's.
    expect(within(pro).getByText('$9 a month')).toBeTruthy();
    expect(within(max).getByText('$19 a month')).toBeTruthy();
    const pay = within(screen.getByRole('group', { name: 'Pay' }));
    await userEvent.click(pay.getByRole('button', { name: 'Yearly · 2 months free' }));
    expect(within(pro).getByText('$90 a year')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Subscribe to Pro yearly' }));
    await waitFor(() => {
      expect(session.leaveFor).toHaveBeenCalledWith('https://dotpane.com/checkout?txn=txn_01abc');
    });
    expect(last(calls)).toMatchObject({
      method: 'POST',
      url: '/api/v1/billing/checkout',
      body: { plan: 'pro', period: 'year' },
    });
    await userEvent.click(pay.getByRole('button', { name: 'Monthly' }));
    await userEvent.click(screen.getByRole('button', { name: 'Subscribe to Max monthly' }));
    await waitFor(() => {
      expect(last(calls).body).toEqual({ plan: 'max', period: 'month' });
    });
  });

  it('TC-BIL-015 a subscriber sees the plan and opens the portal', async () => {
    const calls = stubApi({
      ...billing({ available: true, plan: 'pro', subscription: sub({ period: 'year' }) }),
      'POST /api/v1/billing/portal': {
        status: 200,
        body: { url: 'https://customer-portal.paddle.com/cpl_1' },
      },
    });
    renderApp(<PlanSection />);
    const mine = await screen.findByRole('region', { name: 'Your plan' });
    expect(within(mine).getByText('$90 a year')).toBeTruthy();
    expect(
      within(mine).getByText('Dotpane Pro, billed yearly. Renews on Dec 14, 2026.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Subscribe/ })).toBeNull();
    // A subscriber's cards show their own period's prices, with no switch, and mark their plan.
    expect(screen.queryByRole('group', { name: 'Pay' })).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Pro' })).getByText('Your plan')).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: 'Max' })).getByText('$190 a year'),
    ).toBeTruthy();
    expect(within(mine).getByRole('button', { name: 'Cancel the plan' })).toBeTruthy();
    await userEvent.click(
      within(mine).getByRole('button', { name: 'Payment method and invoices' }),
    );
    await waitFor(() => {
      expect(session.leaveFor).toHaveBeenCalledWith('https://customer-portal.paddle.com/cpl_1');
    });
    expect(last(calls)).toMatchObject({ method: 'POST', url: '/api/v1/billing/portal' });
  });

  it('TC-BIL-015 past due warns; an ended subscription can subscribe again and still see invoices', async () => {
    stubApi(billing({ available: true, plan: 'pro', subscription: sub({ status: 'past_due' }) }));
    const { unmount } = renderApp(<PlanSection />);
    expect(await screen.findByText('Payment due')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Payment method and invoices' })).toBeTruthy();
    unmount();

    stubApi(
      billing({
        available: true,
        plan: 'none',
        subscription: sub({ status: 'canceled', currentPeriodEndsAt: null }),
      }),
    );
    renderApp(<PlanSection />);
    expect(await screen.findByText('Ended')).toBeTruthy();
    expect(screen.getByText(/Subscribe again to get your plan back/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Subscribe to Pro monthly' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Subscribe to Max monthly' })).toBeTruthy();
    // Nothing to switch, and nothing to cancel, once it has ended.
    expect(screen.queryByRole('button', { name: /Switch to/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel the plan' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Payment method and invoices' })).toBeTruthy();
  });

  it('TC-BIL-015 a failed checkout says why and stays on the page', async () => {
    stubApi({
      ...billing({ available: true, plan: 'none', subscription: null }),
      'POST /api/v1/billing/checkout': {
        status: 503,
        body: problem(503, 'BILLING_UNAVAILABLE', 'Payments aren’t available right now.'),
      },
    });
    renderApp(<PlanSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Subscribe to Pro monthly' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Payments aren’t available right now.',
    );
    expect(session.leaveFor).not.toHaveBeenCalled();
  });

  it('TC-BIL-017 Pro switches to Max after saying what it costs; Max switches back', async () => {
    const calls = stubApi({
      ...billing({ available: true, plan: 'pro', subscription: sub() }),
      'POST /api/v1/billing/plan': (call) => {
        const plan = (call.body as { plan: 'pro' | 'max' }).plan;
        return { status: 200, body: { available: true, plan, subscription: sub({ plan }) } };
      },
    });
    renderApp(<PlanSection />);
    const switchButton = await screen.findByRole('button', { name: 'Switch to Max' });
    const meCalls = () => calls.filter((c) => c.url === '/api/v1/me').length;
    await waitFor(() => {
      expect(meCalls()).toBe(1);
    });
    await userEvent.click(switchButton);
    const dialog = screen.getByRole('dialog', { name: 'Switch to Max?' });
    expect(dialog.textContent).toMatch(/Max is \$19 a month\. You pay the difference/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Switch to Max' }));
    expect(
      await screen.findByText('Dotpane Max, billed monthly. Renews on Dec 14, 2026.'),
    ).toBeTruthy();
    expect(screen.getByText('You’re on Max now')).toBeTruthy();
    expect(last(calls.filter((c) => c.method === 'POST'))).toMatchObject({
      url: '/api/v1/billing/plan',
      body: { plan: 'max' },
    });
    // The plan the app goes by is /me's (FR-12.7), so it is read again after a switch.
    await waitFor(() => {
      expect(meCalls()).toBe(2);
    });

    await userEvent.click(screen.getByRole('button', { name: 'Switch to Pro' }));
    const back = screen.getByRole('dialog', { name: 'Switch to Pro?' });
    expect(back.textContent).toMatch(/becomes credit/);
    await userEvent.click(within(back).getByRole('button', { name: 'Switch to Pro' }));
    expect(
      await screen.findByText('Dotpane Pro, billed monthly. Renews on Dec 14, 2026.'),
    ).toBeTruthy();
  });

  it('TC-BIL-017 a refused switch stays in the dialog; no switch once a cancellation is set', async () => {
    stubApi({
      ...billing({ available: true, plan: 'pro', subscription: sub() }),
      'POST /api/v1/billing/plan': {
        status: 409,
        body: problem(409, 'PLAN_CHANGE_UNAVAILABLE', 'Paddle couldn’t change the plan.'),
      },
    });
    const { unmount } = renderApp(<PlanSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Switch to Max' }));
    const dialog = screen.getByRole('dialog', { name: 'Switch to Max?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Switch to Max' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Paddle couldn’t change the plan.',
    );
    unmount();

    stubApi(
      billing({
        available: true,
        plan: 'max',
        subscription: sub({ plan: 'max', cancelsAt: ENDS }),
      }),
    );
    renderApp(<PlanSection />);
    expect(
      await within(await screen.findByRole('region', { name: 'Your plan' })).findByText('Max'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Switch to/ })).toBeNull();
  });
});
