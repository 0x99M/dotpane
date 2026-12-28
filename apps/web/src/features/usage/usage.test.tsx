// @vitest-environment happy-dom
// Usage (UI-BASIC §3.6, FR-10.1) and the sidebar meter (UI-BASIC §2).
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { UsageMeter } from '../../components/shell/UsageMeter.tsx';
import { formatNumber, usageText } from '../../lib/format.ts';
import { meBody, problem, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { explain, hitRate, outcome, startsAgain, tipFor, UsageView } from './UsageView.tsx';

setupDom();

const call = (extra: Record<string, unknown>) => ({
  at: '2026-11-08T10:00:00.000Z',
  paneName: 'Weather',
  method: 'GET',
  host: 'api.github.com',
  urlTemplate: 'https://api.github.com/zen?k={{secrets.GITHUB_TOKEN}}',
  status: 200,
  errorCode: null,
  durationMs: 1234,
  cacheHit: false,
  ...extra,
});

describe('usage', () => {
  it('formats', () => {
    expect(formatNumber(42180)).toBe('42,180');
    expect(usageText(42180, 100000)).toBe('42,180 / 100,000 this month');
    // Cache hits aren't calls (FR-12.7): 10 hits and 50 calls are 60 requests.
    expect(hitRate(10, 50)).toBe('17% (10 of 60 requests)');
    expect(hitRate(0, 0)).toBe('—');
  });

  it('TC-US-004 the month as one number with what is left, the plan, and the latest calls in words', async () => {
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      'GET /api/v1/usage': {
        status: 200,
        body: {
          month: '2026-11',
          proxyCalls: 42180,
          cacheHits: 10000,
          limit: 100000,
          recent: [
            call({ cacheHit: true }),
            call({
              paneName: null,
              status: null,
              errorCode: 'PROXY_HOST_NOT_ALLOWED',
              method: 'POST',
            }),
            call({ status: 401, paneName: 'Tasks', host: 'api.todoist.com' }),
            call({}),
          ],
        },
      },
      'GET /api/v1/secrets/services': {
        status: 200,
        body: {
          services: [
            {
              name: 'Todoist',
              hosts: ['api.todoist.com'],
              slots: [{ name: 'TODOIST_TOKEN', label: 'Todoist token', varies: false }],
              panes: 3,
              slugs: ['todoist-today'],
            },
          ],
        },
      },
    });
    renderApp(<UsageView />);
    const month = await screen.findByRole('region', { name: 'Calls this month' });
    expect(within(month).getByText('42,180')).toBeTruthy();
    expect(within(month).getByText('of 100,000')).toBeTruthy();
    expect(within(month).getByText('57,820 left')).toBeTruthy();
    expect(within(month).getByText('Starts again on 1 December')).toBeTruthy();
    expect(
      within(month).getByRole('meter', { name: 'Calls this month' }).getAttribute('aria-valuetext'),
    ).toBe('42,180 / 100,000 this month');
    expect(month.textContent).toContain(
      '10,000 more were answered from the cache and did not count.',
    );
    const plan = screen.getByRole('region', { name: 'Your plan' });
    expect(await within(plan).findByText('Pro')).toBeTruthy();
    expect(plan.textContent).toContain('panes that use a key wait for the next month');
    expect(within(plan).getByRole('link', { name: 'See the plans' }).getAttribute('href')).toBe(
      '/account/plan',
    );

    const latest = within(screen.getByRole('list', { name: 'Latest calls' }));
    const rows = latest.getAllByRole('listitem');
    expect(rows).toHaveLength(4);
    const [hit, blocked, refused, worked] = rows as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    // The address as the pane wrote it, the key still a placeholder (SEC-05).
    expect(within(hit).getByText('GET api.github.com/zen?k={{secrets.GITHUB_TOKEN}}')).toBeTruthy();
    expect(within(hit).getByText('From the cache · free')).toBeTruthy();
    expect(within(worked).getByText('Worked · 1,234 ms')).toBeTruthy();
    expect(within(blocked).getByText('A deleted pane')).toBeTruthy();
    expect(within(blocked).getByText('Failed · not sent')).toBeTruthy();
    expect(blocked.textContent).toContain('which its manifest doesn’t list');
    // A refused key: who refused it, by name once the services are known, and what to do.
    expect(within(refused).getByText('Failed · 401')).toBeTruthy();
    expect(await within(refused).findByText(/^Todoist refused the key\./u)).toBeTruthy();
    expect(
      within(refused).getByRole('link', { name: 'Replace the Todoist key' }).getAttribute('href'),
    ).toBe('/keys');
    expect(screen.getByText(/^The last 4 calls\. Addresses are shown without/u)).toBeTruthy();

    // Only the failed ones.
    await userEvent.click(screen.getByRole('button', { name: 'Failed · 2' }));
    expect(latest.getAllByRole('listitem')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(latest.getAllByRole('listitem')).toHaveLength(4);
  });

  it('TC-US-004 which panes use the calls: a bar each, a deleted pane, and a tip for one that asks every minute', async () => {
    const P1 = '01930000-0000-7000-8000-0000000000f1';
    stubApi({
      'GET /api/v1/usage': {
        status: 200,
        body: { month: '2026-11', proxyCalls: 9000, cacheHits: 0, limit: 100000, recent: [] },
      },
      'GET /api/v1/usage/panes': {
        status: 200,
        body: {
          month: '2026-11',
          panes: [
            {
              paneId: P1,
              paneName: 'Pull requests',
              gallerySlug: 'pull-requests',
              calls: 8640,
              cacheHits: 0,
              // Six days ago: about one call a minute.
              firstCallAt: new Date(Date.now() - 6 * 86_400_000).toISOString(),
            },
            {
              paneId: null,
              paneName: null,
              gallerySlug: null,
              calls: 360,
              cacheHits: 5,
              firstCallAt: '2026-11-02T10:00:00.000Z',
            },
            // Only cache hits: none of the month's calls are its.
            {
              paneId: '01930000-0000-7000-8000-0000000000f2',
              paneName: 'Clock',
              gallerySlug: 'clock',
              calls: 0,
              cacheHits: 9,
              firstCallAt: '2026-11-02T10:00:00.000Z',
            },
          ],
        },
      },
    });
    renderApp(<UsageView />);
    const section = await screen.findByRole('region', { name: 'Which panes use them' });
    const rows = within(section).getAllByRole('listitem');
    // The first has its picture; the pane that is gone has a mark in its place.
    expect(rows.map((r) => r.textContent)).toEqual(['Pull requests8,640', '?A deleted pane360']);
    expect(within(section).getByRole('link', { name: 'Pull requests' }).getAttribute('href')).toBe(
      `/panes/${P1}`,
    );
    expect(rows[0]?.querySelector('img')?.getAttribute('src')).toBe(
      '/pane-pictures/pull-requests.webp',
    );
    expect(
      within(section).getByText(
        'Pull requests asks about every minute. Every 5 minutes would use about a fifth of that.',
      ),
    ).toBeTruthy();
    expect(within(section).getByRole('link', { name: 'Open the pane' }).getAttribute('href')).toBe(
      `/panes/${P1}`,
    );
    // Nothing called yet.
    expect(screen.getByText(/^No calls yet\./u)).toBeTruthy();
  });

  it('TC-US-004 failed calls in plain words, and when a tip is due', () => {
    const base = {
      at: '2026-11-08T10:00:00.000Z',
      paneName: 'X',
      method: 'GET' as const,
      host: 'api.example.com',
      urlTemplate: 'https://api.example.com/',
      status: null,
      errorCode: null,
      durationMs: 5,
      cacheHit: false,
    };
    const text = (over: object) => explain({ ...base, ...over }, [], '2026-11')?.text ?? '';
    expect(explain(base, [], '2026-11')).toBeUndefined();
    expect(explain({ ...base, status: 200 }, [], '2026-11')).toBeUndefined();
    expect(outcome({ ...base, status: 200 })).toBe('Worked · 5 ms');
    // With no service known for the host, the host stands in, and the action is the Keys page.
    expect(text({ status: 403 })).toMatch(/^api\.example\.com refused the key\./u);
    expect(explain({ ...base, status: 403 }, [], '2026-11')?.action).toEqual({
      label: 'Open Keys',
      href: '/keys',
    });
    expect(text({ status: 404 })).toContain('has nothing at that address');
    expect(text({ status: 429 })).toContain('asks too often');
    expect(text({ status: 502 })).toContain('had a problem of its own');
    expect(text({ status: 418 })).toBe('api.example.com refused the request (status 418).');
    expect(text({ errorCode: 'PROXY_SECRET_NOT_BOUND' })).toContain('isn’t chosen for it');
    expect(text({ errorCode: 'PROXY_SECRET_HOST_MISMATCH' })).toContain(
      'isn’t allowed to go to api.example.com',
    );
    expect(text({ errorCode: 'PROXY_TIMEOUT' })).toContain('took too long');
    expect(text({ errorCode: 'RATE_LIMITED' })).toContain('too many calls in a minute');
    const quota = explain({ ...base, errorCode: 'QUOTA_EXCEEDED' }, [], '2026-12');
    expect(quota?.text).toContain('work again on 1 January');
    expect(quota?.action).toEqual({ label: 'See the plans', href: '/account/plan' });
    expect(text({ errorCode: 'KMS_UNAVAILABLE' })).toContain('Dotpane had a problem of its own');
    expect(startsAgain('2026-02')).toBe('1 March');

    const now = new Date('2026-11-20T00:00:00Z');
    const pane = (calls: number, days: number, name: string | null = 'Feed') => ({
      paneId: null,
      paneName: name,
      gallerySlug: null,
      calls,
      cacheHits: 0,
      firstCallAt: new Date(now.getTime() - days * 86_400_000).toISOString(),
    });
    // About every 2 minutes, and most of the month's calls.
    expect(tipFor([pane(5000, 7), pane(100, 7)], now)?.text).toBe(
      'Feed asks about every 2 minutes. Every 5 minutes would use about two fifths of that.',
    );
    // Slow enough already; too few calls to matter; not the bulk of them; a pane that is gone.
    expect(tipFor([pane(1000, 7)], now)).toBeUndefined();
    expect(tipFor([pane(400, 0.2)], now)).toBeUndefined();
    expect(tipFor([pane(5000, 3), pane(6000, 3)], now)).toBeUndefined();
    expect(tipFor([pane(9000, 6, null)], now)).toBeUndefined();
    expect(tipFor([], now)).toBeUndefined();
  });

  it('empty month and load errors', async () => {
    stubApi({
      'GET /api/v1/usage': {
        status: 200,
        body: { month: '2026-11', proxyCalls: 0, cacheHits: 0, limit: 100000, recent: [] },
      },
    });
    const first = renderApp(<UsageView />);
    expect(await screen.findByText(/^No calls yet\./u)).toBeTruthy();
    expect(screen.getByText(/An answer from the cache doesn’t count\./u)).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Which panes use them' })).toBeNull();
    first.unmount();
    stubApi({ 'GET /api/v1/usage': { status: 500, body: problem(500, 'INTERNAL') } });
    renderApp(<UsageView />);
    expect((await screen.findByRole('alert')).textContent).toContain('Something went wrong');
  });

  it('the sidebar meter shows this month against the limit', async () => {
    stubApi({ 'GET /api/v1/me': { status: 200, body: meBody() } });
    renderApp(<UsageMeter />);
    const meter = await screen.findByRole('meter', { name: 'Proxy calls' });
    expect(meter.getAttribute('aria-valuetext')).toBe('42 / 100,000 this month');
  });

  it('TC-PL-013 on Free the meters show the calls with a key, which are counted once (OQ-136)', async () => {
    const free = {
      'GET /api/v1/me': { status: 200, body: meBody({ plan: 'free' }) },
      'GET /api/v1/usage/once': {
        status: 200,
        body: { callsWithKeys: { used: 1240, limit: 10_000 } },
      },
    };
    stubApi(free);
    const sidebar = renderApp(<UsageMeter />);
    const meter = await screen.findByRole('meter', { name: 'Calls with a key' });
    expect(meter.getAttribute('aria-valuetext')).toBe('1,240 / 10,000, once');
    expect(screen.queryByRole('meter', { name: 'Proxy calls' })).toBeNull();
    sidebar.unmount();

    stubApi({
      ...free,
      'GET /api/v1/usage': {
        status: 200,
        body: { month: '2026-11', proxyCalls: 12, cacheHits: 0, limit: 3000, recent: [] },
      },
    });
    renderApp(<UsageView />);
    const plan = within(await screen.findByRole('region', { name: 'Your plan' }));
    expect(
      (await plan.findByRole('meter', { name: 'Calls with a key' })).getAttribute('aria-valuetext'),
    ).toBe('1,240 / 10,000, once');
    expect(plan.getByText(/10,000 calls with a key, once: they don’t start again\./u)).toBeTruthy();
    // The month's count on Free is for calls without a key.
    expect(
      screen.getByText(/requests without a key that a pane had to send through Dotpane/u),
    ).toBeTruthy();
  });
});
