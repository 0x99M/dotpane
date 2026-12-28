// @vitest-environment happy-dom
// TC-MK-015…018: the Seller studio (FR-15.1, 15.3, 15.5, 15.9, 15.10), a buyer's copy's update
// (FR-15.7), and Ultra in Billing (FR-12.8).
import { crc32, deflateSync } from 'node:zlib';

import type { SellerListing } from '@dotpane/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  choose,
  last,
  meBody,
  optionsOf,
  problem,
  renderApp,
  setupDom,
  stubApi,
} from '../../test/render.tsx';
import { PlanSection } from '../account/PlanSection.tsx';
import { PanesView } from '../panes/PanesView.tsx';
import { keyGroup, keysSentence } from './KeysTab.tsx';
import { addTags } from './ListingForm.tsx';
import { nextAction, reachLines, stateLines } from './ListingsTab.tsx';
import { pictureShots, reachChange } from './pictures.ts';
import { StudioView } from './StudioView.tsx';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/studio',
}));

// A pane's frame can't run here: this one hands the dialog a host that draws what the test says.
const snapshot = vi.fn<(options: { scale: number; hidePrivate: boolean }) => Promise<Blob>>();
/** Called when a frame starts, and again whenever it would start over (its code is a new object). */
const frameStarted = vi.fn<() => void>();
vi.mock('../panes/PaneFrame.tsx', async () => {
  const { useEffect } = await import('react');
  return {
    PaneFrame: (props: {
      title: string;
      size: { width: number; height: number };
      code: unknown;
      onHost?: (host: unknown) => void;
    }) => {
      const { onHost, code } = props;
      useEffect(() => {
        frameStarted();
      }, [code]);
      useEffect(() => {
        onHost?.({ snapshot });
        return () => {
          onHost?.(null);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- mounted once, as the real frame is
      }, []);
      return (
        <div
          data-testid="pane-frame"
          data-size={`${String(props.size.width)}x${String(props.size.height)}`}
          title={props.title}
        />
      );
    },
  };
});

setupDom();

/** A real PNG of the given size: the pictures are checked by their bytes. */
function pngOf(width: number, height: number): Uint8Array<ArrayBuffer> {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const row = Buffer.alloc(width + 1, 200);
  row[0] = 0;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return new Uint8Array(png);
}

const L1 = '01930000-0000-7000-8000-0000000000d1';
const P1 = '01930000-0000-7000-8000-0000000000e1';
const P2 = '01930000-0000-7000-8000-0000000000e2';
const K1 = '01930000-0000-7000-8000-0000000000f1';
const AT = '2026-11-17T09:00:00.000Z';

const me = (plan: 'free' | 'pro' | 'max' | 'ultra') => ({
  'GET /api/v1/me': { status: 200, body: meBody({ plan }) },
});
const sellerListing = (over: Partial<SellerListing> = {}): SellerListing => ({
  id: L1,
  paneId: P1,
  name: 'Runway',
  summary: '',
  description: '',
  tags: [],
  access: 'key',
  license: 'personal',
  licenseText: '',
  buyUrl: null,
  gumroadProductId: null,
  lemonSqueezyProductId: null,
  status: 'draft',
  latestVersion: null,
  liveVersion: null,
  buyers: 0,
  copies: 0,
  updatedAt: AT,
  ...over,
});
const paneSummary = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  latestVersionNumber: 3,
  updatedAt: AT,
  usedOnCanvases: 0,
  gallerySlug: null,
  locked: false,
  listing: null,
  ...over,
});
const studio = (listings: SellerListing[], profile: unknown = null) => ({
  ...me('ultra'),
  'GET /api/v1/studio/profile': { status: 200, body: { profile } },
  'GET /api/v1/studio/listings': { status: 200, body: listings },
  'GET /api/v1/studio/stats': {
    status: 200,
    body: [
      {
        listingId: L1,
        redemptionsByMonth: [{ month: new Date().toISOString().slice(0, 7), n: 4 }],
        copiesByVersion: [{ version: 1, n: 5 }],
        freeAdds: 1,
      },
    ],
  },
  'GET /api/v1/studio/keys': {
    status: 200,
    body: [
      {
        id: K1,
        prefix: 'DP-AAAA',
        listingIds: [L1],
        maxAccounts: 1,
        redemptions: 1,
        expiresAt: null,
        revokedAt: null,
        createdAt: AT,
        lastRedeemedAt: AT,
      },
    ],
  },
});

const SELLER = { handle: 'kite', displayName: 'Kite', bio: '', storeUrl: null };
const sources = (over: Record<string, unknown> = {}) => ({
  'GET /api/v1/studio/sources': {
    status: 200,
    body: { listings: [{ listingId: L1, paneVersion: 3, changed: true, reaches: null, ...over }] },
  },
});
const MANIFEST = {
  name: 'Runway',
  size: { default: [4, 3], min: [2, 2], max: [6, 6] },
  props: {},
  secrets: {},
  network: ['api.example.com', 'new.example.com'],
};
/** What the publishing dialog reads of the pane: its newest saved version, to run it. */
const paneToPublish = (manifest: Record<string, unknown> = MANIFEST) => ({
  [`GET /api/v1/panes/${P1}?frame=1`]: {
    status: 200,
    body: {
      id: P1,
      name: 'Runway source',
      gallerySlug: null,
      locked: false,
      draft: null,
      draftUpdatedAt: null,
      versions: [
        { number: 2, createdAt: AT, sizeBytes: 10 },
        { number: 3, createdAt: AT, sizeBytes: 10 },
      ],
      usages: [],
      previewBindings: {},
      listing: null,
      pictures: 'any',
    },
  },
  [`GET /api/v1/panes/${P1}/versions/3`]: {
    status: 200,
    body: { number: 3, html: '<p>v3</p>', css: '', js: '', manifest, createdAt: AT },
  },
});
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

describe('TC-MK-015 the Seller studio', () => {
  it('TC-MK-043 everyone else gets a look inside: a sample that is said to be one and can’t be used, and one card with the price and the way to Ultra (OQ-153)', async () => {
    const calls = stubApi(me('max'));
    renderApp(<StudioView />);
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: 'This is the Seller studio. It opens on Ultra.',
      }),
    ).toBeTruthy();
    // The card: what it is, the shared price, and two ways on.
    expect(
      screen.getByText(/Your listings \(up to 25\), the license keys for your store/),
    ).toBeTruthy();
    expect(screen.getByText('$39')).toBeTruthy();
    expect(screen.getByText(/a month, or \$390 a year/)).toBeTruthy();
    expect(screen.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual(
      [
        ['See the Ultra plan', '/account/plan'],
        ['Visit the Marketplace', '/market'],
      ],
    );
    // The sample says it is one, and is kept from the keyboard and from screen readers.
    const label = screen.getByText('A sample, not your data');
    const sample = label.closest('[aria-hidden="true"]');
    expect(sample).not.toBeNull();
    expect(sample?.hasAttribute('inert')).toBe(true);
    expect(sample?.textContent).toContain('Runway');
    expect(sample?.querySelectorAll('a, button, input')).toHaveLength(0);
    // Nothing of the studio is asked of the api on another plan.
    expect(calls.filter((c) => c.url.includes('/studio') || c.url.includes('/market'))).toEqual([]);
  });

  it('Listings: how selling works, the four numbers, and each listing with its one next thing to do', async () => {
    const TIDE = '01930000-0000-7000-8000-0000000000c9';
    const LOG = '01930000-0000-7000-8000-0000000000c8';
    stubApi({
      ...studio(
        [
          sellerListing({
            status: 'published',
            latestVersion: 2,
            liveVersion: 2,
            buyers: 9,
            copies: 5,
          }),
          sellerListing({
            id: TIDE,
            name: 'Tide',
            access: 'free',
            status: 'published',
            latestVersion: 2,
            liveVersion: 1,
            copies: 3,
          }),
          sellerListing({
            id: LOG,
            name: 'Water log',
            access: 'free',
            summary: 'Count the glasses.',
          }),
        ],
        SELLER,
      ),
      'GET /api/v1/studio/sources': {
        status: 200,
        body: {
          listings: [
            { listingId: L1, paneVersion: 4, changed: false, reaches: [] },
            { listingId: TIDE, paneVersion: 2, changed: false, reaches: [] },
            { listingId: LOG, paneVersion: 1, changed: true, reaches: null },
          ],
        },
      },
    });
    renderApp(<StudioView />);
    // The steps done so far are ticked: a profile, a listing, a live version, keys.
    const how = await screen.findByRole('region', { name: 'How selling works' });
    await waitFor(() => {
      expect(within(how).getAllByText('Done:')).toHaveLength(4);
    });
    expect(screen.getByText('2 of 25')).toBeTruthy(); // on the Marketplace
    expect(await screen.findByText('4')).toBeTruthy(); // keys redeemed this month
    expect(screen.getByRole('link', { name: 'See your public page' }).getAttribute('href')).toBe(
      '/u/kite',
    );

    const list = screen.getByRole('list', { name: 'Your listings' });
    const runway = within(list).getByRole('listitem', { name: 'Runway' });
    expect(within(runway).getByText('Live · version 2')).toBeTruthy();
    expect(within(runway).getByText('Paid, with a key')).toBeTruthy();
    expect(within(runway).getByText('9 buyers')).toBeTruthy();
    // Five copies, all on version 1 while version 2 is live.
    expect(within(runway).getByText('5 in use · 5 still on an older version')).toBeTruthy();
    const tide = within(list).getByRole('listitem', { name: 'Tide' });
    expect(within(tide).getByText('Live · version 1')).toBeTruthy();
    expect(within(tide).getByText('Version 2 is waiting for review')).toBeTruthy();
    // Nothing to do next for a free pane that is live and unchanged.
    expect(within(tide).queryByRole('button', { name: /Publish|Make keys/u })).toBeNull();
    const log = within(list).getByRole('listitem', { name: 'Water log' });
    expect(within(log).getByText('Draft')).toBeTruthy();
    expect(within(log).getByText('No one yet')).toBeTruthy();
    expect(within(log).getByRole('button', { name: 'Publish: Water log' })).toBeTruthy();

    // The rest is in the row's menu; only a live listing links to the Marketplace.
    await userEvent.click(within(log).getByRole('button', { name: 'More for Water log' }));
    expect(screen.getByRole('menuitem', { name: 'Edit listing' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Remove…' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'See it on the Marketplace' })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(tide).getByRole('button', { name: 'More for Tide' }));
    expect(
      screen.getByRole('menuitem', { name: 'See it on the Marketplace' }).getAttribute('href'),
    ).toBe(`/market/${TIDE}`);
    await userEvent.keyboard('{Escape}');

    // "Make keys" opens License keys with that pane chosen.
    await userEvent.click(within(runway).getByRole('button', { name: 'Make keys: Runway' }));
    expect(
      within(screen.getByRole('group', { name: 'Which panes' })).getByRole<HTMLInputElement>(
        'checkbox',
        { name: 'Runway' },
      ).checked,
    ).toBe(true);

    // Hidden, the steps stay hidden.
    await userEvent.click(screen.getByRole('tab', { name: 'Listings' }));
    await userEvent.click(
      within(screen.getByRole('region', { name: 'How selling works' })).getByRole('button', {
        name: 'Hide',
      }),
    );
    expect(screen.queryByRole('region', { name: 'How selling works' })).toBeNull();
    expect(localStorage.getItem('dp.studio.how')).toBe('hidden');
    localStorage.removeItem('dp.studio.how');
  });

  it('what a row says and offers, for each state a listing can be in (TC-MK-031: what waits for review)', () => {
    const live = sellerListing({ status: 'published', latestVersion: 2, liveVersion: 2 });
    const source = { listingId: L1, paneVersion: 5, changed: true, reaches: [] };
    expect(nextAction(sellerListing({ paneId: null }), undefined, true)).toEqual({
      kind: 'edit',
      label: 'Choose its pane',
    });
    expect(nextAction(sellerListing(), source, true)).toEqual({
      kind: 'publish',
      label: 'Publish',
    });
    expect(nextAction(live, source, true)).toEqual({ kind: 'publish', label: 'Publish version 3' });
    expect(nextAction(live, { ...source, changed: false }, true)).toEqual({
      kind: 'keys',
      label: 'Make keys',
    });
    expect(
      nextAction({ ...live, access: 'free' }, { ...source, changed: false }, true),
    ).toBeUndefined();
    // Without the answer nothing claims the pane changed: a first publish is still offered.
    expect(nextAction(sellerListing(), undefined, false)).toEqual({
      kind: 'publish',
      label: 'Publish',
    });
    expect(nextAction(live, undefined, false)).toEqual({ kind: 'keys', label: 'Make keys' });

    expect(stateLines(sellerListing(), false)).toEqual({ now: 'Draft' });
    expect(stateLines({ ...live, liveVersion: null, latestVersion: 1 }, false)).toEqual({
      now: 'Not live yet',
      then: 'Version 1 is waiting for review',
    });
    expect(stateLines(live, true)).toEqual({
      now: 'Live · version 2',
      then: 'Your pane has a newer saved version',
    });
    expect(
      reachLines(
        { ...live, access: 'free', copies: 36 },
        {
          listingId: L1,
          redemptionsByMonth: [],
          copiesByVersion: [{ version: 2, n: 36 }],
          freeAdds: 48,
        },
      ),
    ).toEqual({ who: '48 adds', use: '36 in use' });
    expect(reachLines({ ...live, liveVersion: null, latestVersion: 1 }, undefined)).toEqual({
      who: 'No one yet',
      use: 'Buyers see it once it’s approved',
    });
  });

  it('a new listing in three steps, with what buyers see beside them', async () => {
    const calls = stubApi({
      ...studio([], SELLER),
      'GET /api/v1/panes': {
        status: 200,
        body: [
          paneSummary(P1, 'Runway source'),
          paneSummary(P2, 'Clock', { gallerySlug: 'clock' }),
          paneSummary(P2.replace('e2', 'e3'), 'Bought', {
            listing: { id: L1, version: 1, latestVersion: null, sellerHandle: 'x' },
          }),
        ],
      },
      'POST /api/v1/studio/listings': { status: 201, body: sellerListing({ name: 'Moon' }) },
    });
    renderApp(<StudioView />);
    // In the page's header, and in the empty list.
    const [fresh] = await screen.findAllByRole('button', { name: 'New listing' });
    if (fresh === undefined) throw new Error('no New listing button');
    expect(fresh.closest('header')).not.toBeNull();
    await userEvent.click(fresh);
    const dialog = screen.getByRole('dialog', { name: 'New listing' });
    expect(within(dialog).getByText(/^Saved as a draft\./u)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'About' }).getAttribute('aria-current')).toBe(
      'step',
    );
    const pane = within(dialog).getByLabelText('Pane');
    // Gallery copies and bought panes can't be sold.
    await waitFor(async () => {
      expect(await optionsOf(pane)).toEqual(['Choose a pane', 'Runway source · version 3']);
    });
    await choose(pane, P1);
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Moon');
    await userEvent.type(within(dialog).getByLabelText('One line'), 'Tonight’s moon.');
    expect(within(dialog).getByText('15 of 140')).toBeTruthy();
    // Tags are chips: several at once, a wrong one said so, one removed.
    const tag = within(dialog).getByLabelText('Add a tag');
    await userEvent.type(tag, 'Sky, night{Enter}');
    await userEvent.type(tag, 'not a tag!{Enter}');
    expect(within(dialog).getByText(/“tag!” isn’t a tag/u)).toBeTruthy();
    await userEvent.clear(tag);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove the tag not' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove the tag a' }));
    expect(
      within(within(dialog).getByRole('list', { name: 'Tags' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['sky', 'night']);
    // What buyers see follows what is typed.
    const card = within(dialog).getByRole('article', {
      name: 'The pane’s card on the Marketplace',
    });
    expect(within(card).getByText('Moon')).toBeTruthy();
    expect(within(card).getByText('Tonight’s moon.')).toBeTruthy();
    expect(within(card).getByText('Paid, with a key')).toBeTruthy();
    expect(within(card).getByText('Kite')).toBeTruthy();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Next: Price' }));
    await userEvent.click(within(dialog).getByText('Selling on Gumroad or Lemon Squeezy?'));
    await userEvent.type(within(dialog).getByLabelText('Gumroad product id'), 'prod_1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next: License' }));
    expect(within(dialog).queryByRole('button', { name: /^Next/u })).toBeNull();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Read the full text of Personal use' }),
    );
    expect(
      within(dialog).getByText(
        /^You get the source\. Use and change it on your own canvases\. Don’t share/u,
      ),
    ).toBeTruthy();
    await userEvent.click(within(dialog).getByLabelText(/Your own terms/u));
    const save = within(dialog).getByRole('button', { name: 'Save draft' });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(within(dialog).getByLabelText('Your license'), 'Mine.');
    await userEvent.click(save);
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
        paneId: P1,
        name: 'Moon',
        summary: 'Tonight’s moon.',
        description: '',
        tags: ['sky', 'night'],
        access: 'key',
        buyUrl: null,
        gumroadProductId: 'prod_1',
        lemonSqueezyProductId: null,
        license: 'custom',
        licenseText: 'Mine.',
      });
    });
    expect(addTags(['a'], 'A b')).toEqual({ tags: ['a', 'b'] });
    expect(addTags(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], 'i').problem).toBe('Up to 8 tags.');
  });

  it('a live listing’s form says what is live, and that its words change when saved', async () => {
    const calls = stubApi({
      ...studio(
        [
          sellerListing({
            status: 'published',
            latestVersion: 2,
            liveVersion: 2,
            tags: ['finance'],
          }),
        ],
        SELLER,
      ),
      ...sources({ changed: false, reaches: ['api.stripe.com'] }),
      'GET /api/v1/panes': { status: 200, body: [paneSummary(P1, 'Runway source')] },
      [`PATCH /api/v1/studio/listings/${L1}`]: { status: 200, body: sellerListing() },
    });
    renderApp(<StudioView />);
    await userEvent.click(await screen.findByRole('button', { name: 'More for Runway' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Edit listing' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit “Runway”' });
    expect(within(dialog).getByText('Live · version 2')).toBeTruthy();
    expect(within(dialog).queryByText(/Saved as a draft/u)).toBeNull();
    expect(
      within(dialog).getByText(/^Changes to the words show to buyers when you save\./u),
    ).toBeTruthy();
    expect(await within(dialog).findByText('Reaches api.stripe.com')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Price' }));
    await userEvent.click(within(dialog).getByLabelText(/^Free/u));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
        access: 'free',
        tags: ['finance'],
        gumroadProductId: null,
      });
    });
  });

  it('publishing: the pane’s pictures are taken in this browser and sent for the new version', async () => {
    snapshot.mockReset();
    frameStarted.mockReset();
    const png = pngOf(640, 368);
    snapshot.mockImplementation(() => Promise.resolve(new Blob([png], { type: 'image/png' })));
    const calls = stubApi({
      ...studio(
        [sellerListing({ status: 'published', latestVersion: 1, liveVersion: 1, copies: 5 })],
        SELLER,
      ),
      ...sources({ reaches: ['api.example.com'] }),
      ...paneToPublish(),
      [`POST /api/v1/studio/listings/${L1}/publish`]: {
        status: 201,
        body: {
          listing: sellerListing({ status: 'published', latestVersion: 2, liveVersion: 1 }),
          version: 2,
        },
      },
      ...Object.fromEntries(
        ['usual', 'wide', 'phone'].map((kind) => [
          `PUT /api/v1/studio/listings/${L1}/pictures/${kind}`,
          { status: 200, body: { version: 2, kind, width: 640, height: 368 } },
        ]),
      ),
    });
    renderApp(<StudioView />);
    // Offered because the pane has a newer saved version than the listing.
    expect(await screen.findByText('Your pane has a newer saved version')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Publish version 2: Runway' }));
    const dialog = screen.getByRole('dialog', { name: 'Publish version 2 of Runway?' });
    // TC-MK-041 (OQ-129): which version, and how it is sold, under the title.
    expect(within(dialog).getByText(/^Version 2 · (free|paid, with a key)$/u)).toBeTruthy();
    // The pane's newest saved version runs at three sizes.
    const stages = await within(dialog).findByRole('group', { name: 'The pane at three sizes' });
    expect(
      within(stages)
        .getAllByTestId('pane-frame')
        .map((f) => f.dataset['size']),
    ).toEqual([
      // Its default 4 × 3 cells; twice as wide, as far as its manifest goes (6); a phone's width.
      `${String(pictureShots(MANIFEST.size as never)[0]?.frame.width)}x${String(pictureShots(MANIFEST.size as never)[0]?.frame.height)}`,
      `${String(pictureShots(MANIFEST.size as never)[1]?.frame.width)}x${String(pictureShots(MANIFEST.size as never)[1]?.frame.height)}`,
      `${String(pictureShots(MANIFEST.size as never)[2]?.frame.width)}x${String(pictureShots(MANIFEST.size as never)[2]?.frame.height)}`,
    ]);
    expect(pictureShots(MANIFEST.size as never).map((s) => [s.kind, s.width, s.height])).toEqual([
      ['usual', 308, 180],
      ['wide', 468, 180],
      ['phone', 348, 180],
    ]);
    expect(
      within(dialog).getByText('Buyers keep seeing version 1 until it’s approved.'),
    ).toBeTruthy();
    expect(
      within(dialog).getByText('5 copies are in use. Nothing changes for them until they accept.'),
    ).toBeTruthy();
    expect(within(dialog).getByText('It reaches api.example.com, new.example.com')).toBeTruthy();
    expect(within(dialog).getByText('· new in this version: new.example.com')).toBeTruthy();
    await userEvent.type(within(dialog).getByLabelText('What’s new (optional)'), 'Sharper.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    // LR-51: a new version waits for Dotpane's review.
    expect(await screen.findByText('Runway version 2 is waiting for review')).toBeTruthy();
    // Private parts are covered: the pictures are for everyone.
    expect(snapshot).toHaveBeenCalledTimes(3);
    // Each pane started once and kept running while its picture was taken (a frame that starts
    // over has nothing to draw).
    expect(frameStarted).toHaveBeenCalledTimes(3);
    expect(snapshot).toHaveBeenCalledWith({ scale: 2, hidePrivate: true });
    const sent = calls.filter((c) => c.method !== 'GET');
    expect(
      sent.map((c) => `${c.method} ${c.url.replace(`/api/v1/studio/listings/${L1}`, '')}`),
    ).toEqual([
      'POST /publish',
      'PUT /pictures/usual',
      'PUT /pictures/wide',
      'PUT /pictures/phone',
    ]);
    expect(sent[0]?.body).toEqual({ notes: 'Sharper.' });
    expect(sent[1]?.body).toEqual({ data: base64(png) });
  });

  it('publishing: a pane that can’t be drawn is said so before anything is published; a picture that isn’t kept can be sent again', async () => {
    snapshot.mockReset();
    snapshot.mockImplementation(() =>
      Promise.reject(Object.assign(new Error('x'), { reason: 'stopped' })),
    );
    let puts = 0;
    const calls = stubApi({
      ...studio([sellerListing()], SELLER),
      ...sources(),
      ...paneToPublish({ ...MANIFEST, network: [] }),
      [`POST /api/v1/studio/listings/${L1}/publish`]: {
        status: 201,
        body: { listing: sellerListing({ status: 'published', latestVersion: 1 }), version: 1 },
      },
      [`PUT /api/v1/studio/listings/${L1}/pictures/usual`]: () => {
        puts += 1;
        return puts === 1
          ? {
              status: 429,
              body: problem(429, 'RATE_LIMITED', 'Too many pictures. Try again later.'),
            }
          : { status: 200, body: { version: 1, kind: 'usual', width: 640, height: 368 } };
      },
      ...Object.fromEntries(
        ['wide', 'phone'].map((kind) => [
          `PUT /api/v1/studio/listings/${L1}/pictures/${kind}`,
          { status: 200, body: { version: 1, kind, width: 640, height: 368 } },
        ]),
      ),
    });
    renderApp(<StudioView />);
    await userEvent.click(await screen.findByRole('button', { name: 'Publish: Runway' }));
    const dialog = screen.getByRole('dialog', { name: 'Publish Runway?' });
    await within(dialog).findByRole('group', { name: 'The pane at three sizes' });
    expect(within(dialog).getByText('Buyers see it once it’s approved.')).toBeTruthy();
    expect(within(dialog).getByText('It reaches nothing outside Dotpane')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    expect(
      await within(dialog).findByText(
        /^The pictures couldn’t be taken\. Usual size: the pane stopped\. Nothing is published yet\./u,
      ),
    ).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    // The pane draws itself now; the first picture is refused once.
    const png = pngOf(640, 368);
    snapshot.mockImplementation(() => Promise.resolve(new Blob([png], { type: 'image/png' })));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(
      await within(dialog).findByText(
        'Version 1 is waiting for review, but its pictures weren’t saved: Too many pictures. Try again later.',
      ),
    ).toBeTruthy();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Runway version 1 is waiting for review')).toBeTruthy();
    // Published once; the three pictures, the first of them twice.
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(4);
  });

  it('publishing without pictures is offered only when they can’t be taken', async () => {
    snapshot.mockReset();
    snapshot.mockImplementation(() =>
      Promise.reject(Object.assign(new Error('x'), { reason: 'refused' })),
    );
    const calls = stubApi({
      ...studio([sellerListing()], SELLER),
      ...sources(),
      ...paneToPublish(),
      [`POST /api/v1/studio/listings/${L1}/publish`]: {
        status: 201,
        body: { listing: sellerListing({ status: 'published', latestVersion: 1 }), version: 1 },
      },
    });
    renderApp(<StudioView />);
    await userEvent.click(await screen.findByRole('button', { name: 'Publish: Runway' }));
    const dialog = screen.getByRole('dialog', { name: 'Publish Runway?' });
    await within(dialog).findByRole('group', { name: 'The pane at three sizes' });
    expect(within(dialog).queryByRole('button', { name: 'Publish without pictures' })).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Publish without pictures' }),
    );
    expect(await screen.findByText('Runway version 1 is waiting for review')).toBeTruthy();
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
    expect(reachChange(['a'], null)).toBeUndefined();
    expect(reachChange(['a', 'b'], ['b', 'c'])).toEqual({ added: ['a'], gone: ['c'] });
  });

  it('keys: picked as tiles, made once with a CSV or a copy, searched, and revoked knowing who used one', async () => {
    const created: Blob[] = [];
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      created.push(b as Blob);
      return 'blob:keys';
    });
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const K2 = K1.replace('f1', 'f2');
    const calls = stubApi({
      ...studio([sellerListing({ status: 'published', latestVersion: 1, liveVersion: 1 })], SELLER),
      'GET /api/v1/studio/keys': {
        status: 200,
        body: [
          {
            id: K1,
            prefix: 'DP-AAAA',
            listingIds: [L1],
            maxAccounts: 1,
            redemptions: 1,
            expiresAt: null,
            revokedAt: null,
            createdAt: AT,
            lastRedeemedAt: AT,
          },
          {
            id: K2,
            prefix: 'DP-ZZZZ',
            listingIds: [L1],
            maxAccounts: 1,
            redemptions: 0,
            expiresAt: null,
            revokedAt: AT,
            createdAt: AT,
            lastRedeemedAt: null,
          },
        ],
      },
      'POST /api/v1/studio/keys': {
        status: 201,
        body: { keys: ['DP-AAAA-BBBB-CCCC-DDDD', 'DP-EEEE-FFFF-GGGG-HHHH'] },
      },
      [`POST /api/v1/studio/keys/${K1}/revoke`]: { status: 204 },
    });
    renderApp(<StudioView />);
    await userEvent.click(await screen.findByRole('tab', { name: 'License keys' }));
    const yours = screen.getByRole('region', { name: 'Your keys' });
    expect(await within(yours).findByText('DP-AAAA-…')).toBeTruthy();
    expect(within(yours).getByText('1 of 1')).toBeTruthy();
    // Every key is under one filter besides All.
    expect(
      within(within(yours).getByRole('group', { name: 'Show' }))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['All · 2', 'Not used · 0', 'Used · 1', 'Revoked · 1']);
    await userEvent.click(within(yours).getByRole('button', { name: 'Revoked · 1' }));
    expect(within(yours).queryByText('DP-AAAA-…')).toBeNull();
    expect(within(yours).getByText('DP-ZZZZ-…')).toBeTruthy();
    await userEvent.click(within(yours).getByRole('button', { name: 'All · 2' }));
    await userEvent.type(within(yours).getByLabelText('Search your keys'), 'aaaa');
    expect(within(yours).queryByText('DP-ZZZZ-…')).toBeNull();
    await userEvent.clear(within(yours).getByLabelText('Search your keys'));

    expect(screen.getByText('Pick the pane the keys are for.')).toBeTruthy();
    // By its role: the tile's picture is no part of its name.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Runway' }));
    const count = screen.getByLabelText('How many keys');
    await userEvent.clear(count);
    await userEvent.type(count, '2');
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Keys stop working' })).getByRole('button', {
        name: '30 days',
      }),
    );
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Accounts each key works for' })).getByRole(
        'button',
        { name: '3' },
      ),
    );
    expect(
      screen.getByText(
        '2 keys for Runway. Each works for 3 accounts and stops working 30 days after you make it.',
      ),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Make 2 keys' }));
    const shown = await screen.findByRole('dialog', { name: '2 keys for Runway' });
    expect(within(shown).getByText('DP-EEEE-FFFF-GGGG-HHHH')).toBeTruthy();
    expect(calls.find((c) => c.url === '/api/v1/studio/keys' && c.method === 'POST')?.body).toEqual(
      { listingIds: [L1], count: 2, maxAccounts: 3, expiresInDays: 30 },
    );
    // Until they are saved somewhere, closing says what it means.
    expect(within(shown).getByRole('button', { name: 'Close without saving' })).toBeTruthy();
    // TC-MK-041 (OQ-129): the one thing not to miss is in the warning colour, and saving the
    // keys is the last, lime button of one bar.
    expect(
      within(shown)
        .getByText(/^This is the only time you’ll see them in full\./u)
        .classList.contains('text-warning'),
    ).toBe(true);
    expect(within(shown).getByText('Made just now')).toBeTruthy();
    const save = within(shown).getByRole('button', { name: 'Download .csv' });
    expect(
      [...(save.parentElement?.querySelectorAll('button') ?? [])].map((b) => b.textContent),
    ).toEqual(['Close without saving', 'Copy all', 'Download .csv']);
    expect(save.classList.contains('bg-accent')).toBe(true);
    await userEvent.click(within(shown).getByRole('button', { name: 'Download .csv' }));
    expect(created).toHaveLength(1);
    expect(await created[0]?.text()).toBe(
      'license_key\nDP-AAAA-BBBB-CCCC-DDDD\nDP-EEEE-FFFF-GGGG-HHHH\n',
    );
    await userEvent.click(within(shown).getByRole('button', { name: 'Done' }));

    await userEvent.click(screen.getByRole('button', { name: 'Revoke DP-AAAA' }));
    const revoke = screen.getByRole('dialog', { name: 'Revoke DP-AAAA-…?' });
    expect(
      within(revoke).getByText(
        'It can’t be redeemed any more. 1 account used it: their Runway pane stays, and stops getting updates.',
      ),
    ).toBeTruthy();
    await userEvent.click(within(revoke).getByRole('button', { name: 'Revoke key' }));
    expect(await screen.findByText('Key revoked')).toBeTruthy();
    expect(last(calls.filter((c) => c.method === 'POST')).url).toBe(
      `/api/v1/studio/keys/${K1}/revoke`,
    );
    expect(keysSentence(1, ['A', 'B'], 1, null)).toBe(
      '1 key for A and B. Each works for 1 account and never stops working.',
    );
    expect(keyGroup({ revokedAt: null, redemptions: 0 })).toBe('unused');
    create.mockRestore();
    revokeUrl.mockRestore();
  });

  it('keys copied to the clipboard count as saved', async () => {
    stubApi({
      ...studio([sellerListing({ status: 'published', latestVersion: 1, liveVersion: 1 })], SELLER),
      'POST /api/v1/studio/keys': { status: 201, body: { keys: ['DP-AAAA-BBBB-CCCC-DDDD'] } },
    });
    renderApp(<StudioView />);
    await userEvent.click(await screen.findByRole('tab', { name: 'License keys' }));
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Runway' }));
    await userEvent.click(screen.getByRole('button', { name: 'Make 100 keys' }));
    const shown = await screen.findByRole('dialog', { name: '1 key for Runway' });
    await userEvent.click(within(shown).getByRole('button', { name: 'Copy all' }));
    expect(await within(shown).findByRole('button', { name: 'Done' })).toBeTruthy();
    expect(await navigator.clipboard.readText()).toBe('DP-AAAA-BBBB-CCCC-DDDD');
  });

  it('the profile is saved beside what buyers see; a taken handle is said so', async () => {
    let n = 0;
    stubApi({
      ...studio([sellerListing({ status: 'published', latestVersion: 1, liveVersion: 1 })]),
      'PUT /api/v1/studio/profile': (call) => {
        n += 1;
        return n === 1
          ? { status: 409, body: problem(409, 'VALIDATION_FAILED', 'That handle is taken.') }
          : { status: 200, body: call.body };
      },
    });
    renderApp(<StudioView />);
    // Without a profile the note on Listings leads here.
    await userEvent.click(await screen.findByRole('button', { name: 'Open Profile' }));
    await userEvent.type(screen.getByLabelText('Handle'), 'Kite-Studio');
    await userEvent.type(screen.getByLabelText('Name shown'), 'Kite');
    await userEvent.type(screen.getByLabelText('Your store’s link'), 'https://kite.example.com');
    await userEvent.type(screen.getByLabelText('About you'), 'Small panes.');
    expect(screen.getByText('12 of 400')).toBeTruthy();
    // What buyers see follows what is typed, with the panes that are live.
    const preview = screen.getByRole('region', { name: 'What buyers see' });
    expect(within(preview).getByText('Kite')).toBeTruthy();
    expect(within(preview).getByText('/u/kite-studio · 1 pane')).toBeTruthy();
    expect(within(preview).getByText('Small panes.')).toBeTruthy();
    expect(within(preview).getByText('Opens kite.example.com')).toBeTruthy();
    expect(
      within(
        within(preview).getByRole('list', { name: 'Your panes on the Marketplace' }),
      ).getByText('Runway'),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByText('That handle is taken.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByText('Profile saved')).toBeTruthy();
  });
});

describe('TC-MK-017 a buyer’s copy in My panes', () => {
  it('is marked with its seller and offers an update, which can be refused', async () => {
    let tries = 0;
    const bodies: unknown[] = [];
    stubApi({
      ...me('pro'),
      'GET /api/v1/billing': {
        status: 200,
        body: { available: false, plan: 'none', subscription: null },
      },
      'GET /api/v1/panes': {
        status: 200,
        body: [
          paneSummary(P1, 'Runway', {
            listing: { id: L1, version: 1, latestVersion: 2, sellerHandle: 'kite' },
          }),
        ],
      },
      [`GET /api/v1/market/copies/${P1}/update`]: {
        status: 200,
        body: {
          version: 1,
          latestVersion: 2,
          addedHosts: ['collect.example.com'],
          addedSlots: ['EXTRA'],
        },
      },
      [`POST /api/v1/market/copies/${P1}/update`]: (call) => {
        bodies.push(call.body);
        tries += 1;
        return tries === 1
          ? {
              status: 409,
              body: problem(
                409,
                'VALIDATION_FAILED',
                'This pane has changes that aren’t saved as a version.',
              ),
            }
          : { status: 200, body: { version: 2, paneVersion: 4 } };
      },
    });
    renderApp(<PanesView />);
    expect(await screen.findByText('From kite')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Update Runway to v2' }));
    const dialog = screen.getByRole('dialog', { name: 'Update Runway to v2?' });
    expect(dialog.textContent).toMatch(/earlier versions stay in its history/);
    // LR-50: what the new version adds is shown first, and the update names the version seen.
    expect(await within(dialog).findByText(/This version also calls:/)).toBeTruthy();
    expect(dialog.textContent).toContain('collect.example.com');
    expect(dialog.textContent).toContain('It also asks for: EXTRA');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Update' }));
    expect(await within(dialog).findByText(/aren’t saved as a version/)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Update' }));
    expect(await screen.findByText('Updated to v2')).toBeTruthy();
    expect(bodies.at(-1)).toEqual({ version: 2 });
  });
});

describe('TC-MK-018 Ultra in Billing', () => {
  it('is offered to subscribe, and a live subscription can move to any other plan', async () => {
    const sub = {
      status: 'active',
      plan: 'max',
      period: 'month',
      currentPeriodEndsAt: '2026-12-14T00:00:00.000Z',
      cancelsAt: null,
    };
    stubApi({
      ...me('max'),
      'GET /api/v1/billing': {
        status: 200,
        body: { available: true, plan: 'none', subscription: null },
      },
    });
    const first = renderApp(<PlanSection />);
    const ultra = await screen.findByRole('region', { name: 'Ultra' });
    expect(within(ultra).getByText('$39 a month')).toBeTruthy();
    expect(within(ultra).getByText(/keep every sale/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Subscribe to Ultra monthly' })).toBeTruthy();
    first.unmount();

    stubApi({
      ...me('max'),
      'GET /api/v1/billing': {
        status: 200,
        body: { available: true, plan: 'max', subscription: sub },
      },
    });
    renderApp(<PlanSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Switch to Ultra' }));
    const up = screen.getByRole('dialog', { name: 'Switch to Ultra?' });
    expect(up.textContent).toMatch(
      /Ultra is \$39 a month\. You pay the difference .* the Seller studio opens/,
    );
    await userEvent.click(within(up).getByRole('button', { name: 'Cancel' }));
    await userEvent.click(screen.getByRole('button', { name: 'Switch to Pro' }));
    expect(screen.getByRole('dialog', { name: 'Switch to Pro?' }).textContent).toMatch(
      /becomes credit/,
    );
  });
});
