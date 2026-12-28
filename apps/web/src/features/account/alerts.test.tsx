// @vitest-environment happy-dom
// TC-AL-008 (FR-19.3–19.5): the Alerts card in Account and the app's side of dash.alert.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiClient, type FetchLike } from '../../lib/api/client.ts';
import { renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { createHostApi, notifyAlert } from '../canvas/host-api.ts';
import { AlertsSection, isNew } from './AlertsSection.tsx';

setupDom();
afterEach(() => {
  Reflect.deleteProperty(globalThis, 'Notification');
});

const ID = '01930000-0000-7000-8000-00000000000a';
const CANVAS = '01930000-0000-7000-8000-0000000000c1';
const AT = '2026-11-19T10:00:00.000Z';

/** A stand-in for the browser's Notification, recording what was shown. */
function fakeNotification(permission: NotificationPermission) {
  const shown: { title: string; body: string | undefined }[] = [];
  class Fake {
    static permission = permission;
    static requestPermission = vi.fn(() => {
      Fake.permission = 'granted';
      return Promise.resolve('granted' as NotificationPermission);
    });
    onclick: (() => void) | null = null;
    constructor(title: string, options?: { body?: string }) {
      shown.push({ title, body: options?.body });
    }
    close() {
      return undefined;
    }
  }
  Object.defineProperty(globalThis, 'Notification', { configurable: true, value: Fake });
  return { shown, Fake };
}

describe('Settings → Alerts (FR-19.3, FR-19.5)', () => {
  const alert = (over: Record<string, unknown>) => ({
    id: ID,
    paneName: 'Revenue',
    canvasName: 'Ops',
    canvasId: CANVAS,
    title: '<b>Revenue</b> dropped',
    body: 'Down 12%',
    emailed: true,
    createdAt: AT,
    ...over,
  });

  it('TC-AL-008 shows the latest alerts as text, marks the new ones, points to the user’s own channels, and asks for notifications', async () => {
    const { Fake } = fakeNotification('default');
    const OLD = '01930000-0000-7000-8000-00000000000b';
    const calls = stubApi({
      'GET /api/v1/alerts': {
        status: 200,
        body: {
          // The api still sends `email` and `emailed` (always false) for tabs from before a deploy.
          email: false,
          alerts: [
            alert({}),
            alert({ id: OLD, title: 'An older one', createdAt: '2026-11-18T10:00:00.000Z' }),
          ],
        },
      },
      // Looking answers how things stood: one came since the last look, from a Gallery pane.
      'POST /api/v1/alerts/seen': {
        status: 200,
        body: {
          seenAt: '2026-11-19T09:00:00.000Z',
          newCount: 1,
          pictures: [{ alertId: ID, gallerySlug: 'stripe-balance' }],
        },
      },
    });
    renderApp(<AlertsSection />);
    // The pane's text is shown as text, never as markup.
    expect(await screen.findByText('<b>Revenue</b> dropped')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Ops' })[0]?.getAttribute('href')).toBe(
      `/c/${CANVAS}`,
    );
    // Opening the section is looking: the api is told once, and this visit still marks the new one.
    await screen.findByText('1 new since you last looked');
    expect(
      calls.filter((c) => c.method === 'POST' && c.url === '/api/v1/alerts/seen'),
    ).toHaveLength(1);
    const rows = within(screen.getByRole('list', { name: 'Latest alerts' })).getAllByRole(
      'listitem',
    );
    expect(rows.map((r) => r.textContent.startsWith('New: '))).toEqual([true, false]);
    expect(rows[0]?.querySelector('img')?.getAttribute('src')).toBe(
      '/pane-pictures/stripe-balance.webp',
    );
    expect(rows[1]?.querySelector('img')).toBeNull();
    // No email from Dotpane: no switch for it, and a pointer to the user's own channels.
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByText(/your own ntfy, Slack or Discord/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'How to set it up' }).getAttribute('href')).toBe(
      'https://dotpane.com/docs/dash-alert',
    );
    const browser = within(screen.getByRole('region', { name: 'In this browser' }));
    expect(browser.getByText('Off')).toBeTruthy();
    await userEvent.click(browser.getByRole('button', { name: 'Turn on' }));
    expect(Fake.requestPermission).toHaveBeenCalled();
    // The card is drawn again with the browser's new answer.
    expect(
      await within(await screen.findByRole('region', { name: 'In this browser' })).findByText('On'),
    ).toBeTruthy();
  });

  it('TC-AL-008 blocked notifications say how to allow them; nothing yet says how alerts come', async () => {
    fakeNotification('denied');
    stubApi({
      'GET /api/v1/alerts': { status: 200, body: { email: false, alerts: [] } },
      'POST /api/v1/alerts/seen': {
        status: 200,
        body: { seenAt: null, newCount: 0, pictures: [] },
      },
    });
    renderApp(<AlertsSection />);
    const browser = within(screen.getByRole('region', { name: 'In this browser' }));
    expect(browser.getByText('Blocked')).toBeTruthy();
    expect(browser.getByText(/is blocking notifications from Dotpane/u)).toBeTruthy();
    expect(browser.queryByRole('list')).toBeNull();
    await userEvent.click(browser.getByRole('button', { name: 'Show me where' }));
    expect(browser.getAllByRole('listitem')).toHaveLength(3);
    expect(await screen.findByText(/^No alerts yet\./u)).toBeTruthy();
    expect(screen.queryByText(/new since you last looked/u)).toBeNull();
    // Everything is new before the first look; afterwards only what came later.
    expect(isNew(AT, null)).toBe(true);
    expect(isNew(AT, '2026-11-19T10:00:00.000Z')).toBe(false);
    expect(isNew(AT, '2026-11-19T09:59:59.000Z')).toBe(true);
  });
});

describe('dash.alert in the app (FR-19.4)', () => {
  it('TC-AL-008 posts the alert for its placement, and notifies only when allowed and away', async () => {
    const { shown } = fakeNotification('granted');
    const bodies: unknown[] = [];
    const fetch: FetchLike = (_url, init) => {
      bodies.push(typeof init.body === 'string' ? JSON.parse(init.body) : null);
      return Promise.resolve(
        new Response(JSON.stringify({ sent: bodies.length === 1, emailed: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    };
    const host = createHostApi(new ApiClient({ fetch }));
    const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    // The pane gets only `sent`, not the api's leftover `emailed`.
    expect(await host.alert?.(ID, { title: 'Low stock', key: 'stock' })).toEqual({ sent: true });
    expect(bodies[0]).toEqual({ instanceId: ID, title: 'Low stock', key: 'stock' });
    expect(shown).toEqual([{ title: 'Low stock', body: '' }]);
    // A repeat that wasn't sent shows nothing.
    await host.alert?.(ID, { title: 'Low stock', key: 'stock' });
    expect(shown).toHaveLength(1);
    // Looking at the page: no notification; not allowed: none either.
    focused.mockReturnValue(true);
    notifyAlert('Seen already', undefined);
    focused.mockReturnValue(false);
    fakeNotification('denied');
    notifyAlert('Not allowed', undefined);
    expect(shown).toHaveLength(1);
    focused.mockRestore();
  });
});
