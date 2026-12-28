// @vitest-environment happy-dom
// Invite friends (FR-16.7, FR-16.8): the page and its sidebar link.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { problem, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { InviteView, OFFER, postLinks, slots, stateText } from './InviteView.tsx';

setupDom();

const LINK = 'https://app.dotpane.com/i/k3x9q2mz';

function clipboard(value: { writeText: (text: string) => Promise<void> }) {
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
}

function body(overrides: Record<string, unknown> = {}) {
  return {
    link: LINK,
    code: 'k3x9q2mz',
    signupOpen: false,
    signedUp: 4,
    qualified: 1,
    monthsEarned: 0,
    nextIn: 2,
    capReached: false,
    people: [
      { who: 's•••@example.com', joinedAt: '2026-11-12T10:00:00.000Z', status: 'counted' },
      { who: 'a•••@example.com', joinedAt: '2026-11-09T10:00:00.000Z', status: 'paid' },
      { who: 'k•••@example.com', joinedAt: '2026-11-02T10:00:00.000Z', status: 'free' },
    ],
    ...overrides,
  };
}

describe('Invite friends', () => {
  it('TC-RF-015 the link with Copy, post links, the next free month, how it works and the people invited', async () => {
    stubApi({
      'GET /api/v1/invites': { status: 200, body: body() },
      // OQ-116: which day each paying person is on.
      'GET /api/v1/invites/progress': {
        status: 200,
        body: {
          daysNeeded: 30,
          people: body().people.map((p) => ({ ...p, paidDay: p.status === 'paid' ? 12 : null })),
        },
      },
    });
    const writeText = vi.fn(() => Promise.resolve());
    clipboard({ writeText });
    renderApp(<InviteView />);

    expect(await screen.findByRole('heading', { name: OFFER })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Invite friends' })).toBeTruthy();
    // Shown without "https://"; Copy gives the whole link.
    const field = screen.getByLabelText<HTMLInputElement>('Your invite link');
    expect(field.value).toBe('app.dotpane.com/i/k3x9q2mz');
    expect(field.readOnly).toBe(true);
    expect(
      screen.getByText(
        'Dotpane is invite-only for now: your link works for people on the invite list.',
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledWith(LINK);
    expect(
      await screen.findByText('Copied. Paste it anywhere: a post, a chat, an email.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy();
    expect(
      screen
        .getByText('Copied. Paste it anywhere: a post, a chat, an email.')
        .getAttribute('aria-live'),
    ).toBe('polite');

    const posts = within(screen.getByRole('list', { name: 'Post your link' }));
    const x = new URL(posts.getByRole('link', { name: 'Post on X' }).getAttribute('href') ?? '');
    expect(`${x.origin}${x.pathname}`).toBe('https://x.com/intent/post');
    expect(x.searchParams.get('url')).toBe(LINK);
    expect(x.searchParams.get('text')).toContain('Dotpane');
    const li = new URL(
      posts.getByRole('link', { name: 'Post on LinkedIn' }).getAttribute('href') ?? '',
    );
    expect(`${li.origin}${li.pathname}`).toBe('https://www.linkedin.com/sharing/share-offsite/');
    expect(li.searchParams.get('url')).toBe(LINK);
    const mail = posts.getByRole('link', { name: 'Email' }).getAttribute('href') ?? '';
    expect(mail.startsWith('mailto:?subject=Dotpane&body=')).toBe(true);
    expect(decodeURIComponent(mail)).toContain(LINK);
    for (const a of posts.getAllByRole('link')) expect(a.getAttribute('rel')).toContain('noopener');

    // The next free month as three places: one counted, one on day 12 of 30, one still open.
    const next = screen.getByRole('region', { name: 'Your next free month' });
    expect(within(next).getByText('1 of 3')).toBeTruthy();
    const places = within(next).getByRole('list', { name: 'Toward your next free month' });
    await waitFor(() => {
      expect(
        within(places)
          .getAllByRole('listitem')
          .map((li) => li.textContent),
      ).toEqual(['SCounted', 'ADay 12 of 30', '+One more']);
    });
    expect(
      within(next).getByText('2 more people who stay a month, and you get a free month.'),
    ).toBeTruthy();
    expect(within(next).getByText('Free months earned so far: 0')).toBeTruthy();

    expect(screen.getByRole('heading', { name: 'How it works' })).toBeTruthy();
    const how = screen.getByRole('region', { name: 'How it works' });
    expect(within(how).getAllByRole('listitem')).toHaveLength(3);
    expect(within(how).getByText(/Up to 12 free months a year\./)).toBeTruthy();
    expect(within(how).getByText(/doesn’t count\./)).toBeTruthy();

    const people = within(screen.getByRole('region', { name: 'People you invited' }));
    expect(people.getByText('4 signed up · 1 stayed a month')).toBeTruthy();
    const rows = people.getAllByRole('listitem');
    const [counted, paying, onFree] = rows as [HTMLElement, HTMLElement, HTMLElement];
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('s•••@example.com'),
      expect.stringContaining('a•••@example.com'),
      expect.stringContaining('k•••@example.com'),
    ]);
    expect(within(counted).getByText('Joined 12 November')).toBeTruthy();
    expect(within(counted).getByText('Stayed a month · counted')).toBeTruthy();
    expect(within(paying).getByText('On a paid plan · day 12 of 30')).toBeTruthy();
    expect(within(onFree).getByText('On Free · counts once they pay')).toBeTruthy();
    expect(people.getByText('We show only the first letter of each address.')).toBeTruthy();
  });

  it('TC-RF-015 without the days, people keep their state; the places follow who counted and who pays', () => {
    const person = (who: string, status: 'free' | 'paid' | 'counted', paidDay: number | null) => ({
      who,
      joinedAt: '2026-11-01T10:00:00.000Z',
      status,
      paidDay,
    });
    expect(stateText(person('a', 'paid', null), 30)).toBe('On a paid plan');
    const base = body() as unknown as Parameters<typeof slots>[0];
    // Nobody counted in this round, two paying: the further along comes first.
    expect(
      slots(
        { ...base, qualified: 3, nextIn: 3 },
        [
          person('x•••@a.com', 'counted', null),
          person('b•••@a.com', 'paid', 4),
          person('c•••@a.com', 'paid', 20),
        ],
        30,
      ).map((p) => [p.who, p.text]),
    ).toEqual([
      ['c•••@a.com', 'Day 20 of 30'],
      ['b•••@a.com', 'Day 4 of 30'],
      [null, 'One more'],
    ]);
    // Two counted and nobody paying: one place open. A counted person who left keeps their place.
    expect(
      slots({ ...base, qualified: 2, nextIn: 1 }, [person('s•••@a.com', 'counted', null)], 30).map(
        (p) => [p.who, p.text],
      ),
    ).toEqual([
      ['s•••@a.com', 'Counted'],
      [null, 'Counted'],
      [null, 'One more'],
    ]);
    expect(slots({ ...base, qualified: 0, nextIn: 3 }, [], 30).map((p) => p.text)).toEqual([
      'To come',
      'To come',
      'One more',
    ]);
  });

  it('open sign-up, one more to go, the yearly limit, nobody yet, a failed copy and errors', async () => {
    stubApi({
      'GET /api/v1/invites': {
        status: 200,
        body: body({ signupOpen: true, nextIn: 1, people: [] }),
      },
    });
    clipboard({ writeText: () => Promise.reject(new Error('denied')) });
    const first = renderApp(<InviteView />);
    expect(
      await screen.findByText('One more person who stays a month, and you get a free month.'),
    ).toBeTruthy();
    expect(screen.queryByText(/invite-only for now/)).toBeNull();
    expect(screen.getByText(/Nobody yet\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(
      await screen.findByText('Couldn’t copy. Select the link and copy it yourself.'),
    ).toBeTruthy();
    first.unmount();

    stubApi({ 'GET /api/v1/invites': { status: 200, body: body({ capReached: true }) } });
    const second = renderApp(<InviteView />);
    expect(await screen.findByText(/You’ve had 12 free months this year/)).toBeTruthy();
    second.unmount();

    let fail = true;
    stubApi({
      'GET /api/v1/invites': () =>
        fail ? { status: 503, body: problem(503, 'INTERNAL') } : { status: 200, body: body() },
    });
    renderApp(<InviteView />);
    const retry = await screen.findByRole('button', { name: /try again/i });
    fail = false;
    fireEvent.click(retry);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: OFFER })).toBeTruthy();
    });
  });

  it('post links carry the invite link', () => {
    expect(postLinks(LINK).map((p) => p.label)).toEqual(['Post on X', 'Post on LinkedIn', 'Email']);
  });
});
