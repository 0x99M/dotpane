// @vitest-environment happy-dom
// TC-MK-011…014: the Marketplace in the app (FR-15.2, FR-15.4–15.6, SEC-26).
import { MARKET, type PublicListing, type PublicListingSummary } from '@dotpane/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { last, problem, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { ListingView, reachSentence } from './ListingView.tsx';
import { countText, freshness, MarketView } from './MarketView.tsx';
import { httpsUrl, keysCsv, listingPictureUrl, pictureKind, reachesText } from './parts.tsx';
import { SellerView } from './SellerView.tsx';

setupDom();

const L1 = '01930000-0000-7000-8000-0000000000d1';
const L2 = '01930000-0000-7000-8000-0000000000d2';
const P1 = '01930000-0000-7000-8000-0000000000e1';
const AT = '2026-11-17T09:00:00.000Z';

const summary = (over: Partial<PublicListingSummary> = {}): PublicListingSummary => ({
  id: L1,
  name: 'Runway',
  summary: 'Months of cash left.',
  tags: ['finance'],
  access: 'key',
  seller: { handle: 'kite-studio', displayName: 'Kite Studio' },
  reach: { hosts: ['api.bank.example'], secrets: ['BANK_TOKEN'] },
  version: 2,
  updatedAt: AT,
  ...over,
});
const listing = (over: Partial<PublicListing> = {}): PublicListing => ({
  ...summary(),
  description: 'From your bank feed.',
  license: 'personal',
  licenseText: 'You get the source.',
  buyUrl: 'https://kite.example.com/runway',
  storeKeys: ['gumroad'],
  versions: [
    { number: 2, notes: 'Faster.', at: AT },
    { number: 1, notes: '', at: AT },
  ],
  ...over,
});

describe('TC-MK-042 the Marketplace with no listings (OQ-134)', () => {
  it('says what it is, where to go meanwhile, who could be first, and how buying works', async () => {
    stubApi({
      'GET /api/v1/market/listings': { status: 200, body: [] },
      'GET /api/v1/market/pictures': { status: 200, body: { listings: [] } },
    });
    renderApp(<MarketView />);
    const empty = within(await screen.findByRole('region', { name: 'Nothing is listed yet.' }));
    expect(empty.getByText(/sell them on their own stores/u)).toBeTruthy();
    expect(empty.getByRole('link', { name: 'Open the Gallery' }).getAttribute('href')).toBe(
      '/gallery',
    );
    // The shelf's first place is for developers, and says the plan selling is on.
    expect(empty.getByText('Your pane could be the first one here.')).toBeTruthy();
    expect(empty.getByText('On Ultra')).toBeTruthy();
    expect(empty.getByRole('link', { name: 'Sell your panes' }).getAttribute('href')).toBe(
      '/studio',
    );
    // No search, filters or topics over an empty shelf.
    expect(screen.queryByRole('searchbox')).toBeNull();

    const how = within(screen.getByRole('region', { name: 'How buying a pane works' }));
    expect(how.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('Find a pane'),
      expect.stringContaining('Get it from the seller'),
      expect.stringContaining('Redeem the key'),
    ]);

    await userEvent.click(empty.getByRole('button', { name: 'Redeem a key' }));
    expect(await screen.findByRole('dialog', { name: 'Redeem a key' })).toBeTruthy();
  });
});

describe('TC-MK-011 browsing the Marketplace', () => {
  it('lists panes picture first, and narrows them by words, access and topic in the browser', async () => {
    const calls = stubApi({
      'GET /api/v1/market/listings': {
        status: 200,
        body: [
          summary(),
          summary({
            id: L2,
            name: 'Moon phase',
            summary: 'Tonight’s moon.',
            access: 'free',
            tags: ['sky'],
            reach: { hosts: [], secrets: [] },
          }),
        ],
      },
      // FR-15.10: only Runway has pictures.
      'GET /api/v1/market/pictures': {
        status: 200,
        body: { listings: [{ listingId: L1, version: 2, kinds: ['usual', 'wide'] }] },
      },
    });
    renderApp(<MarketView />);
    expect(await screen.findByRole('link', { name: 'Runway' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Runway' }).getAttribute('href')).toBe(`/market/${L1}`);
    expect(screen.getByRole('status').textContent).toBe('2 panes');
    // The card: its picture from the api, named by its version; Paid on it; who sells it and
    // what it calls, in plain words.
    const runway = screen.getByRole('article', { name: 'Runway' });
    await waitFor(() => {
      expect(runway.querySelector('img')?.getAttribute('src')).toBe(
        `/api/v1/market/listings/${L1}/pictures/usual?v=2`,
      );
    });
    expect(within(runway).getByText('Paid')).toBeTruthy();
    expect(within(runway).getByText('Kite Studio')).toBeTruthy();
    expect(within(runway).getByText('Reaches api.bank.example')).toBeTruthy();
    // A pane without pictures shows its letter; so does one whose picture can't be had.
    const moon = screen.getByRole('article', { name: 'Moon phase' });
    expect(moon.querySelector('img')).toBeNull();
    expect(within(moon).getByText('M')).toBeTruthy();
    expect(within(moon).getByText('Free')).toBeTruthy();
    expect(within(moon).getByText('Doesn’t use the internet')).toBeTruthy();
    const picture = runway.querySelector('img');
    if (picture === null) throw new Error('no picture');
    fireEvent.error(picture);
    expect(runway.querySelector('img')).toBeNull();

    const show = within(screen.getByRole('group', { name: 'Show' }));
    await userEvent.click(show.getByRole('button', { name: 'Free' }));
    expect(screen.queryByRole('link', { name: 'Runway' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Moon phase' })).toBeTruthy();
    await userEvent.click(show.getByRole('button', { name: 'Everything' }));
    // Topics come from the panes' tags.
    const topics = within(screen.getByRole('group', { name: 'Topics' }));
    await userEvent.click(topics.getByRole('button', { name: 'Finance' }));
    expect(screen.queryByRole('link', { name: 'Moon phase' })).toBeNull();
    await userEvent.click(topics.getByRole('button', { name: 'Finance' }));
    await userEvent.type(
      screen.getByRole('searchbox', { name: 'Search the Marketplace' }),
      'kite cash',
    );
    expect(screen.getByRole('status').textContent).toBe('1 pane');
    await userEvent.type(
      screen.getByRole('searchbox', { name: 'Search the Marketplace' }),
      ' zebra',
    );
    expect(screen.getByText('No pane matches. Try another word or filter.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(screen.getByRole('status').textContent).toBe('2 panes');
    // Narrowing doesn't ask the api again.
    expect(calls.filter((c) => c.url.startsWith('/api/v1/market/listings'))).toHaveLength(1);
    // The quiet actions: selling, and a key in hand.
    expect(screen.getByRole('link', { name: 'Sell your panes' }).getAttribute('href')).toBe(
      '/studio',
    );
    await userEvent.click(screen.getByRole('button', { name: 'I have a key' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('TC-MK-038 the two newest lead as wide cards; the order can change', async () => {
    const at = (day: number) => `2026-11-${String(day).padStart(2, '0')}T09:00:00.000Z`;
    const many = ['Delta', 'Charlie', 'Bravo', 'Alpha', 'Echo'].map((name, i) =>
      summary({
        id: `01930000-0000-7000-8000-0000000000f${String(i)}`,
        name,
        version: i === 0 ? 1 : 2,
        updatedAt: at(20 - i),
        seller: {
          handle: i < 3 ? 'kite-studio' : 'ada',
          displayName: i < 3 ? 'Kite Studio' : 'Ada',
        },
      }),
    );
    stubApi({ 'GET /api/v1/market/listings': { status: 200, body: many } });
    renderApp(<MarketView />);
    const lead = within(await screen.findByRole('region', { name: 'New and updated' }));
    expect(
      lead.getAllByRole('article').map((a) => within(a).getByRole('link').textContent),
    ).toEqual(['Delta', 'Charlie']);
    // A featured card says what the pane does.
    expect(lead.getAllByText('Months of cash left.')).toHaveLength(2);
    const all = () =>
      within(screen.getByRole('list', { name: 'Panes' }))
        .getAllByRole('link')
        .map((a) => a.textContent);
    expect(all()).toEqual(['Bravo', 'Alpha', 'Echo']);
    expect(screen.getByRole('status').textContent).toBe('5 panes from 2 sellers');
    // By name, nothing leads: every pane is in the one list.
    await userEvent.click(screen.getByRole('button', { name: 'Sort: Newest first' }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Name, A to Z' }));
    expect(screen.queryByRole('region', { name: 'New and updated' })).toBeNull();
    expect(all()).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']);
  });

  it('LR-54 a full page offers more; while there are more, a search asks the api too', async () => {
    const page0 = Array.from({ length: MARKET.browsePageSize }, (_, i) =>
      summary({
        id: `01930000-0000-7000-8000-${i.toString(16).padStart(12, '0')}`,
        name: `Pane ${String(i)}`,
      }),
    );
    const moon = summary({
      id: L2,
      name: 'Moon phase',
      summary: 'Tonight’s moon.',
      access: 'free',
      tags: ['sky'],
    });
    const calls = stubApi({
      'GET /api/v1/market/listings': { status: 200, body: page0 },
      'GET /api/v1/market/listings?page=1': { status: 200, body: [moon] },
      'GET /api/v1/market/listings?q=moon': { status: 200, body: [moon] },
    });
    renderApp(<MarketView />);
    expect(await screen.findByRole('link', { name: 'Pane 0' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(`${String(MARKET.browsePageSize)} panes`);
    // A pane on a page not loaded yet is still found: the api is asked once typing pauses.
    const search = screen.getByRole('searchbox', { name: 'Search the Marketplace' });
    await userEvent.type(search, 'moon');
    expect(await screen.findByRole('link', { name: 'Moon phase' }, { timeout: 3000 })).toBeTruthy();
    expect(calls.filter((c) => c.url === '/api/v1/market/listings?q=moon')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    // Without a search: the next page, then nothing more to show.
    await userEvent.clear(search);
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toBe(
        `${String(MARKET.browsePageSize + 1)} panes`,
      );
    });
    expect(screen.getByRole('link', { name: 'Moon phase' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('helpers: what a pane calls, how fresh it is, pictures, https links, the CSV of keys', () => {
    // One wording on every card, the storefront's and a seller's page's.
    expect(reachesText({ hosts: [], secrets: [] })).toBe('Doesn’t use the internet');
    expect(reachesText({ hosts: ['a.example.com'], secrets: ['T'] })).toBe('Reaches a.example.com');
    expect(reachesText({ hosts: ['a.example.com', 'b', 'c'], secrets: [] })).toBe(
      'Reaches a.example.com and 2 more',
    );
    expect(reachSentence({ hosts: [], secrets: [] })).toBe(
      'It doesn’t use the internet: it runs in your browser.',
    );
    expect(reachSentence({ hosts: ['a.example.com', 'b.example.com'], secrets: [] })).toBe(
      'It reaches only a.example.com, b.example.com.',
    );
    const now = new Date('2026-11-20T09:00:00.000Z');
    expect(freshness(summary({ version: 1, updatedAt: AT }), now)).toBe('New this week');
    expect(freshness(summary({ version: 3, updatedAt: AT }), now)).toBe('Updated 3 days ago');
    expect(freshness(summary({ version: 1, updatedAt: '2026-11-01T09:00:00.000Z' }), now)).toBe(
      'Added 19 days ago',
    );
    expect(countText([summary()])).toBe('1 pane');
    expect(listingPictureUrl(L1, 'wide', 3)).toBe(
      `/api/v1/market/listings/${L1}/pictures/wide?v=3`,
    );
    // The size asked for when there is one, otherwise the nearest the listing has.
    const has = { listingId: L1, version: 1, kinds: ['phone' as const] };
    expect(pictureKind(has, 'wide')).toBe('phone');
    expect(pictureKind({ ...has, kinds: ['usual', 'wide'] }, 'wide')).toBe('wide');
    expect(pictureKind(undefined)).toBeUndefined();
    expect(httpsUrl('https://x.example.com/a')?.host).toBe('x.example.com');
    for (const bad of [
      'http://x.example.com',
      'javascript:alert(1)',
      'https://u:p@x.example.com',
      'nope',
      null,
    ])
      expect(httpsUrl(bad), String(bad)).toBeNull();
    expect(keysCsv(['DP-AAAA-BBBB-CCCC-DDDD', 'DP-EEEE-FFFF-GGGG-HHHH'])).toBe(
      'license_key\nDP-AAAA-BBBB-CCCC-DDDD\nDP-EEEE-FFFF-GGGG-HHHH\n',
    );
  });
});

describe('TC-MK-012 a pane’s page', () => {
  it('a paid pane: its pictures, how buying works, what to count on, and a store link that says it leaves Dotpane', async () => {
    stubApi({
      [`GET /api/v1/market/listings/${L1}`]: { status: 200, body: listing() },
      'GET /api/v1/market/pictures': {
        status: 200,
        body: { listings: [{ listingId: L1, version: 2, kinds: ['usual', 'phone'] }] },
      },
      'GET /api/v1/market/sellers/kite-studio': {
        status: 200,
        body: {
          handle: 'kite-studio',
          displayName: 'Kite Studio',
          bio: '',
          storeUrl: null,
          since: '2026-11-02T09:00:00.000Z',
          listings: [summary(), summary({ id: L2, name: 'Moon phase' })],
        },
      },
    });
    renderApp(<ListingView id={L1} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Runway' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Marketplace' }).getAttribute('href')).toBe('/market');
    // Its pictures, at the sizes it has; choosing one shows it large.
    const large = await screen.findByRole('img', { name: 'Runway, usual size' });
    expect(large.getAttribute('src')).toBe(`/api/v1/market/listings/${L1}/pictures/usual?v=2`);
    const sizes = within(screen.getByRole('group', { name: 'Sizes' }));
    expect(sizes.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Usual size',
      'On a phone',
    ]);
    await userEvent.click(sizes.getByRole('button', { name: 'On a phone' }));
    expect(screen.getByRole('img', { name: 'Runway, on a phone' }).getAttribute('src')).toBe(
      `/api/v1/market/listings/${L1}/pictures/phone?v=2`,
    );

    expect(screen.getByRole('region', { name: 'About this pane' }).textContent).toContain(
      'From your bank feed.',
    );
    const news = screen.getByRole('region', { name: 'What’s new' });
    expect(within(news).getByText(/^Version 2 · /u)).toBeTruthy();
    expect(within(news).getByText('Faster.')).toBeTruthy();
    expect(within(news).getByText('Earlier versions')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'License: personal use' })).toBeTruthy();

    // Buying, as three steps, with the facts a buyer can count on.
    const steps = within(screen.getByRole('list', { name: 'How buying works' }));
    expect(steps.getAllByRole('listitem')).toHaveLength(3);
    expect(steps.getByText(/Dotpane takes no part in the sale/u)).toBeTruthy();
    expect(screen.getByText(/Keys from Gumroad work here too/)).toBeTruthy();
    const facts = screen.getByRole('region', { name: 'What you can count on' });
    expect(facts.textContent).toContain('It reaches only api.bank.example.');
    expect(facts.textContent).toContain('A pane can never reach anything it didn’t declare.');
    expect(within(facts).getByText('key: BANK_TOKEN')).toBeTruthy();
    expect(facts.textContent).toContain('Checked by Dotpane before this version was listed.');

    // The seller, since when, and their other panes.
    const seller = within(screen.getByRole('region', { name: 'The seller' }));
    expect(seller.getByRole('link', { name: /Kite Studio/ }).getAttribute('href')).toBe(
      '/u/kite-studio',
    );
    expect(await seller.findByText('Selling here since Nov 2026 · 2 panes')).toBeTruthy();
    expect(seller.getByRole('link', { name: 'Moon phase' }).getAttribute('href')).toBe(
      `/market/${L2}`,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Buy from Kite Studio' }));
    const leave = screen.getByRole('dialog', { name: 'You’re leaving Dotpane' });
    expect(within(leave).getByText('https://kite.example.com/runway')).toBeTruthy();
    // TC-MK-040 (OQ-128): where it leads, in the title row and as the address's own line.
    expect(within(leave).getByText('to the seller’s own store')).toBeTruthy();
    expect(within(leave).getByText('kite.example.com')).toBeTruthy();
    expect(within(leave).getByText(/^Kite Studio sells on their own store\./u)).toBeTruthy();
    const open = within(leave).getByRole('link', { name: 'Open the store' });
    expect(open.getAttribute('href')).toBe('https://kite.example.com/runway');
    expect(open.getAttribute('target')).toBe('_blank');
    expect(open.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('a pane without pictures says so, and shows its letter', async () => {
    stubApi({ [`GET /api/v1/market/listings/${L1}`]: { status: 200, body: listing() } });
    renderApp(<ListingView id={L1} />);
    expect(
      await screen.findByText('The seller hasn’t added pictures of this pane yet.'),
    ).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Sizes' })).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Pictures' })).getByText('R')).toBeTruthy();
  });

  it('a free pane is added once its license is accepted; a report is sent', async () => {
    const calls = stubApi({
      [`GET /api/v1/market/listings/${L2}`]: {
        status: 200,
        body: listing({ id: L2, name: 'Moon', access: 'free', buyUrl: null, storeKeys: [] }),
      },
      [`POST /api/v1/market/listings/${L2}/add`]: {
        status: 201,
        body: { panes: [{ paneId: P1, listingId: L2, name: 'Moon' }] },
      },
      [`POST /api/v1/market/listings/${L2}/report`]: { status: 204 },
    });
    renderApp(<ListingView id={L2} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add to My panes' }));
    const dialog = screen.getByRole('dialog', { name: 'Add Moon?' });
    // TC-MK-040 (OQ-128): whose pane it is, under the title.
    expect(within(dialog).getByText('by Kite Studio · Free')).toBeTruthy();
    const add = within(dialog).getByRole('button', { name: 'Add to My panes' });
    expect((add as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(within(dialog).getByLabelText('I accept the seller’s license'));
    await userEvent.click(add);
    // The result is said once, and "Open it" is a button beside Done.
    const openIt = await screen.findByRole('link', { name: 'Open it' });
    expect(openIt.getAttribute('href')).toBe(`/panes/${P1}`);
    const done = screen.getByRole('dialog', { name: 'Added to My panes' });
    expect(within(done).getByRole('status').textContent).toBe(
      'Moon is in My panes, with its source.',
    );
    expect(within(done).getByText('Moon · by Kite Studio')).toBeTruthy();
    expect(openIt.parentElement).toBe(
      within(done).getByRole('button', { name: 'Done' }).parentElement,
    );
    expect(last(calls)).toMatchObject({ method: 'POST', body: { acceptLicense: true } });
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));

    await userEvent.click(screen.getByRole('button', { name: 'Report this pane' }));
    const report = screen.getByRole('dialog', { name: 'Report Moon' });
    expect(within(report).getByText('by Kite Studio')).toBeTruthy();
    expect(within(report).getByText(/^Tell Dotpane what is wrong:/u)).toBeTruthy();
    await userEvent.type(
      within(report).getByLabelText('What’s wrong'),
      'Calls a host it shouldn’t.',
    );
    await userEvent.click(within(report).getByRole('button', { name: 'Send report' }));
    await waitFor(() => {
      expect(last(calls)).toMatchObject({
        url: `/api/v1/market/listings/${L2}/report`,
        body: { reason: 'Calls a host it shouldn’t.' },
      });
    });
  });
});

describe('TC-MK-013 redeeming a key', () => {
  it('checks the key, shows every pane it opens, and adds them once the license is accepted', async () => {
    const calls = stubApi({
      [`GET /api/v1/market/listings/${L1}`]: { status: 200, body: listing() },
      'POST /api/v1/market/redeem/check': (call) =>
        (call.body as { key: string }).key === 'BAD'
          ? { status: 422, body: problem(422, 'VALIDATION_FAILED', 'This key isn’t valid.') }
          : {
              status: 200,
              body: {
                listings: [listing(), listing({ id: L2, name: 'Payroll' })],
                kind: 'dotpane',
                expiresAt: null,
              },
            },
      'POST /api/v1/market/redeem': {
        status: 201,
        body: {
          panes: [
            { paneId: P1, listingId: L1, name: 'Runway' },
            { paneId: P1.replace('e1', 'e2'), listingId: L2, name: 'Payroll' },
          ],
        },
      },
    });
    renderApp(<ListingView id={L1} />);
    await userEvent.click(await screen.findByRole('button', { name: 'I have a key' }));
    let dialog = screen.getByRole('dialog', { name: 'Redeem a key' });
    // TC-MK-040 (OQ-128): the two steps are said under the title.
    expect(within(dialog).getByText('Step 1 of 2')).toBeTruthy();
    await userEvent.type(within(dialog).getByLabelText('License key'), 'BAD');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Check key' }));
    expect(await within(dialog).findByText('This key isn’t valid.')).toBeTruthy();
    const input = within(dialog).getByLabelText('License key');
    await userEvent.clear(input);
    await userEvent.type(input, ' DP-AAAA-BBBB-CCCC-DDDD ');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Check key' }));
    dialog = await screen.findByRole('dialog', { name: 'Check the panes' });
    expect(within(dialog).getByText('Step 2 of 2')).toBeTruthy();
    expect(within(dialog).getByText(/It opens 2 panes/)).toBeTruthy();
    expect(last(calls).body).toEqual({ key: 'DP-AAAA-BBBB-CCCC-DDDD', listingId: L1 });
    await userEvent.click(within(dialog).getByLabelText('I accept the seller’s license'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to My panes' }));
    dialog = await screen.findByRole('dialog', { name: 'Added to My panes' });
    expect(within(dialog).queryByText(/^Step \d of 2/u)).toBeNull();
    expect(within(dialog).getByRole('link', { name: 'Open Runway' }).getAttribute('href')).toBe(
      `/panes/${P1}`,
    );
    expect(within(dialog).getByRole('link', { name: 'Open Payroll' })).toBeTruthy();
    expect(last(calls.filter((c) => c.method === 'POST')).body).toEqual({
      key: 'DP-AAAA-BBBB-CCCC-DDDD',
      listingId: L1,
      acceptLicense: true,
    });
  });
});

describe('TC-MK-014 a seller’s public page', () => {
  it('shows the seller and their panes; Get panes leaves Dotpane; an unknown seller says so', async () => {
    stubApi({
      'GET /api/v1/market/sellers/kite-studio': {
        status: 200,
        body: {
          handle: 'kite-studio',
          displayName: 'Kite Studio',
          bio: 'Panes for founders.',
          storeUrl: 'https://kite.example.com',
          since: AT,
          listings: [summary()],
        },
      },
    });
    const first = renderApp(<SellerView handle="kite-studio" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Kite Studio' })).toBeTruthy();
    expect(screen.getByText('Panes for founders.')).toBeTruthy();
    // Their initial, since when they sell, and where Get panes leads.
    expect(screen.getByText('K')).toBeTruthy();
    expect(screen.getByText(/^1 pane · selling since [A-Z][a-z]+ \d{4}$/u)).toBeTruthy();
    expect(screen.getByText('Opens kite.example.com in a new tab')).toBeTruthy();
    // Each pane says how it is bought and where it reaches; the seller isn't named again.
    const card = screen.getByRole('article', { name: 'Runway' });
    expect(within(card).getByRole('link', { name: 'Runway' })).toBeTruthy();
    expect(within(card).getByText('Paid, with a key')).toBeTruthy();
    expect(within(card).getByText(reachesText(summary().reach))).toBeTruthy();
    expect(within(card).queryByText('Kite Studio')).toBeNull();
    expect(reachesText({ hosts: [], secrets: [] })).toBe('Doesn’t use the internet');
    expect(reachesText({ hosts: ['api.stripe.com'], secrets: [] })).toBe('Reaches api.stripe.com');
    expect(reachesText({ hosts: ['a.example', 'b.example', 'c.example'], secrets: [] })).toBe(
      'Reaches a.example and 2 more',
    );
    expect(screen.getByText(/You buy on the seller’s own store, not on Dotpane\.$/u)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Get panes' }));
    expect(
      within(screen.getByRole('dialog', { name: 'You’re leaving Dotpane' }))
        .getByRole('link', { name: 'Open the store' })
        .getAttribute('href'),
    ).toBe('https://kite.example.com/');
    first.unmount();
    stubApi({});
    renderApp(<SellerView handle="nobody" />);
    expect(await screen.findByRole('heading', { name: 'No seller here' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See the Marketplace' }).getAttribute('href')).toBe(
      '/market',
    );
  });
});
