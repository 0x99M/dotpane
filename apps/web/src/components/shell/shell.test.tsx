// @vitest-environment happy-dom
// App shell (UI-BASIC §2; OQ-116, screen 3): the canvas list and its active state, reorder by
// keyboard and drag (OQ-32), the places, collapsing to icons, the account menu, the phone's menu,
// new canvas.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  canvasBody,
  ids,
  meBody,
  problem,
  renderApp,
  setupDom,
  stubApi,
} from '../../test/render.tsx';
import { AppShell } from './AppShell.tsx';
import { CanvasList } from './CanvasList.tsx';
import { useSidebarOutOfTheWay } from './collapsed.ts';
import { KindPicker, NARROW_DIALOG } from './KindPicker.tsx';
import { PageHeader } from './PageHeader.tsx';
import { keyboardMove, moveItem } from './reorder.ts';
import { activeCanvasId, Sidebar } from './Sidebar.tsx';

const nav = vi.hoisted(() => ({ pathname: '/', push: vi.fn(), replace: vi.fn() }));
const session = vi.hoisted(() => ({ leaveForSignIn: vi.fn() }));
vi.mock('../../lib/session.ts', () => session);
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
}));

setupDom();
beforeEach(() => {
  window.localStorage.clear();
  nav.pathname = '/';
  nav.push.mockReset();
  nav.replace.mockReset();
});

const THREE = [
  canvasBody(ids.canvasA, 'Home', 0, 3),
  canvasBody(ids.canvasB, 'Work', 1, 1),
  canvasBody(ids.canvasC, 'Ops', 2, 0),
];

/** A stateful canvases api: PATCH {position} reorders what later GETs return (OQ-32). */
function canvasServer(initial: ReturnType<typeof canvasBody>[]) {
  let list = initial;
  const routes: Parameters<typeof stubApi>[0] = {
    'GET /api/v1/canvases': () => ({ status: 200, body: list }),
  };
  for (const canvas of initial)
    routes[`PATCH /api/v1/canvases/${canvas.id}`] = (call) => {
      const from = list.findIndex((c) => c.id === canvas.id);
      const { position } = call.body as { position: number };
      list = moveItem(list, from, position).map((c, i) => ({ ...c, position: i }));
      return { status: 200, body: list.find((c) => c.id === canvas.id) };
    };
  return routes;
}

const names = () =>
  within(screen.getByRole('list', { name: 'Canvases' }))
    .getAllByRole('link')
    .map((a) => a.querySelector('span')?.textContent);

describe('reorder helpers', () => {
  it('moveItem moves and clamps without mutating', () => {
    const list = ['a', 'b', 'c'];
    expect(moveItem(list, 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveItem(list, 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveItem(list, 1, 99)).toEqual(['a', 'c', 'b']);
    expect(moveItem(list, 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(list, 5, 0)).toEqual(list);
    expect(list).toEqual(['a', 'b', 'c']);
  });

  it('keyboardMove: Alt+↑/↓ only, within bounds', () => {
    const k = (key: string, mods: Partial<Record<'alt' | 'ctrl' | 'meta' | 'shift', boolean>>) => ({
      key,
      altKey: mods.alt ?? false,
      ctrlKey: mods.ctrl ?? false,
      metaKey: mods.meta ?? false,
      shiftKey: mods.shift ?? false,
    });
    expect(keyboardMove(k('ArrowUp', { alt: true }), 1, 3)).toBe(0);
    expect(keyboardMove(k('ArrowDown', { alt: true }), 1, 3)).toBe(2);
    expect(keyboardMove(k('ArrowUp', { alt: true }), 0, 3)).toBeUndefined();
    expect(keyboardMove(k('ArrowDown', { alt: true }), 2, 3)).toBeUndefined();
    expect(keyboardMove(k('ArrowDown', {}), 1, 3)).toBeUndefined();
    expect(keyboardMove(k('ArrowDown', { alt: true, shift: true }), 1, 3)).toBeUndefined();
    expect(keyboardMove(k('ArrowDown', { alt: true, ctrl: true }), 1, 3)).toBeUndefined();
    expect(keyboardMove(k('ArrowDown', { alt: true, meta: true }), 1, 3)).toBeUndefined();
    expect(keyboardMove(k('Enter', { alt: true }), 1, 3)).toBeUndefined();
  });

  it('activeCanvasId reads /c/:id', () => {
    expect(activeCanvasId(`/c/${ids.canvasA}`)).toBe(ids.canvasA);
    expect(activeCanvasId(`/c/${ids.canvasA}/x`)).toBe(ids.canvasA);
    expect(activeCanvasId('/panes')).toBeUndefined();
  });
});

describe('CanvasList', () => {
  it('lists canvases in order, with pane counts for screen readers; the active one is aria-current', async () => {
    stubApi({ 'GET /api/v1/canvases': { status: 200, body: THREE } });
    renderApp(<CanvasList activeId={ids.canvasB} />);
    const work = await screen.findByRole('link', { name: /Work/ });
    expect(work.getAttribute('href')).toBe(`/c/${ids.canvasB}`);
    expect(work.getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: /Home/ }).getAttribute('aria-current')).toBeNull();
    expect(screen.getByRole('link', { name: 'Home 3 panes' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Work 1 pane' })).toBeTruthy();
    expect(names()).toEqual(['Home', 'Work', 'Ops']);
  });

  it('Alt+↓ moves the focused canvas: PATCH position, optimistic order, announced', async () => {
    const calls = stubApi(canvasServer(THREE));
    renderApp(<CanvasList activeId={undefined} />);
    const home = await screen.findByRole('link', { name: /Home/ });
    home.focus();
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await waitFor(() => {
      expect(names()).toEqual(['Work', 'Home', 'Ops']);
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('link', { name: /Home/ }));
    });
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(patch?.body).toEqual({ position: 1 });
    expect(patch?.headers['content-type']).toBe('application/json');
    expect(screen.getByText('Home moved to position 2 of 3')).toBeTruthy();
  });

  it('a failed reorder rolls back and shows a toast', async () => {
    stubApi({
      'GET /api/v1/canvases': { status: 200, body: THREE },
      [`PATCH /api/v1/canvases/${ids.canvasC}`]: {
        status: 500,
        body: problem(500, 'INTERNAL'),
      },
    });
    renderApp(<CanvasList activeId={undefined} />);
    const ops = await screen.findByRole('link', { name: /Ops/ });
    ops.focus();
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(await screen.findByText("Couldn't reorder canvases")).toBeTruthy();
    await waitFor(() => {
      expect(names()).toEqual(['Home', 'Work', 'Ops']);
    });
  });

  it('drag and drop moves a canvas to the drop target', async () => {
    const calls = stubApi(canvasServer(THREE));
    renderApp(<CanvasList activeId={undefined} />);
    const items = await screen.findAllByRole('listitem');
    const [first, , last] = items as [HTMLElement, HTMLElement, HTMLElement];
    const dataTransfer = { effectAllowed: '' };
    fireEvent.dragStart(last, { dataTransfer });
    expect(last.className).toContain('opacity-50');
    fireEvent.dragOver(first, { dataTransfer });
    fireEvent.drop(first, { dataTransfer });
    fireEvent.dragEnd(last, { dataTransfer });
    await waitFor(() => {
      expect(names()).toEqual(['Ops', 'Home', 'Work']);
    });
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ position: 0 });
  });

  it('dropping on itself or with nothing dragged does nothing', async () => {
    const calls = stubApi({ 'GET /api/v1/canvases': { status: 200, body: THREE } });
    renderApp(<CanvasList activeId={undefined} />);
    const items = (await screen.findAllByRole('listitem')) as [HTMLElement, HTMLElement];
    fireEvent.drop(items[0], { dataTransfer: {} });
    fireEvent.dragStart(items[0], { dataTransfer: { effectAllowed: '' } });
    fireEvent.drop(items[0], { dataTransfer: {} });
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
  });

  it('other keys do not reorder', async () => {
    const calls = stubApi({ 'GET /api/v1/canvases': { status: 200, body: THREE } });
    renderApp(<CanvasList activeId={undefined} />);
    (await screen.findByRole('link', { name: /Home/ })).focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
  });

  it('empty, loading and error states', async () => {
    stubApi({ 'GET /api/v1/canvases': { status: 200, body: [] } });
    const first = renderApp(<CanvasList activeId={undefined} />);
    expect(screen.getByLabelText('Loading canvases')).toBeTruthy();
    expect(await screen.findByText('No canvases yet.')).toBeTruthy();
    first.unmount();

    let fail = true;
    stubApi({
      'GET /api/v1/canvases': () =>
        fail ? { status: 500, body: problem(500, 'INTERNAL') } : { status: 200, body: THREE },
    });
    renderApp(<CanvasList activeId={undefined} />);
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load canvases.");
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('link', { name: /Home/ })).toBeTruthy();
  });

  it('an expired session sends the user to sign in', async () => {
    stubApi({
      'GET /api/v1/canvases': { status: 401, body: problem(401, 'UNAUTHENTICATED') },
    });
    const { onUnauthenticated } = renderApp(<CanvasList activeId={undefined} />);
    await waitFor(() => {
      expect(onUnauthenticated).toHaveBeenCalled();
    });
  });
});

describe('AppShell', () => {
  function stubShell(
    shares: unknown[] = [],
    more: Record<string, { status: number; body?: unknown }> = {},
  ) {
    return stubApi({
      ...more,
      'GET /api/v1/canvases': { status: 200, body: THREE },
      'GET /api/v1/me': { status: 200, body: meBody() },
      'GET /api/v1/shared': { status: 200, body: { shares } },
      'POST /api/v1/auth/logout': { status: 204 },
      'POST /api/v1/canvases': (call) => ({
        status: 201,
        body: canvasBody(ids.canvasC, (call.body as { name: string }).name, 3),
      }),
    });
  }

  it('renders the side menu (the places, canvases, account) beside the page', async () => {
    nav.pathname = '/keys';
    stubShell();
    renderApp(
      <AppShell>
        <PageHeader title="Keys" actions={<button type="button">Add a key</button>} />
      </AppShell>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Keys' })).toBeTruthy();
    const main = screen.getByRole('navigation', { name: 'Main' });
    expect(within(main).getByRole('link', { name: 'Keys' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(within(main).getByRole('link', { name: 'My panes' }).getAttribute('href')).toBe(
      '/panes',
    );
    // In the order of the design: the places, then the canvases.
    const labels = within(main)
      .getAllByRole('link')
      .map((a) => a.textContent);
    expect(labels.slice(0, 7)).toEqual([
      'Dotpane',
      'My panes',
      'Gallery',
      'Marketplace',
      // FR-21.14: the row with a second line; with no wall to read, the plain one.
      'Public canvasShow what you make',
      'Keys',
      'Seller studioUltra',
    ]);
    // Usage and Invite friends moved into the account menu.
    expect(within(main).queryByRole('link', { name: 'Usage' })).toBeNull();
    expect(await within(main).findByRole('link', { name: /Work/ })).toBeTruthy();
    const account = await screen.findByRole('button', { name: /ada@example\.com/ });
    expect(within(account).getByText('Pro plan')).toBeTruthy();
  });

  it('TC-WL-041 "Public canvas" stands out: a line about the wall, a dot when it has panes, and a dot on the folded menu (FR-21.14)', async () => {
    const none = { shown: 0, opened: 0, clicks: 0 };
    const entry = (onWallToday: boolean) => ({
      id: '01930000-0000-7000-8000-0000000000a1',
      paneId: '01930000-0000-7000-8000-0000000000d4',
      paneName: 'Promo',
      details: {
        name: 'Pipekin',
        by: 'Pipekin',
        tagline: '',
        link: 'https://pipekin.example',
        categories: ['saas'],
      },
      state: 'public',
      isPublic: true,
      onWallToday,
      note: null,
      sentAt: '2026-11-29T10:00:00.000Z',
      publicSince: '2026-11-29T12:00:00.000Z',
      stats: { today: none, week: none },
    });
    const mine = (drawnToday: number, own: unknown) => ({
      'GET /api/v1/wall/mine': {
        status: 200,
        body: { plan: 'pro', size: { w: 4, h: 2 }, drawnToday, entry: own },
      },
    });
    const row = () =>
      within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', {
        name: /^Public canvas/,
      });

    // Two panes on the wall, none of them the user's: the count, and the dot.
    const calls = stubShell([], mine(2, null));
    const first = renderApp(<AppShell>page</AppShell>);
    await waitFor(() => {
      expect(row().textContent).toBe('Public canvas2 panes on the wall');
    });
    expect(row().getAttribute('href')).toBe('/wall/mine');
    expect(row().dataset['wallNav']).toBe('live');
    // The menu reads the user's own page only, never the public routes (limited per address).
    expect(calls.map((c) => c.url).filter((u) => u.includes('/wall'))).toEqual([
      '/api/v1/wall/mine',
    ]);
    first.unmount();

    // The user's own pane is in today's first rows: that is the news (OQ-160).
    stubShell([], mine(1, entry(true)));
    const second = renderApp(<AppShell>page</AppShell>);
    await waitFor(() => {
      expect(row().textContent).toBe('Public canvasYour pane is in today’s first rows');
    });
    second.unmount();

    // No wall today and no pane of their own: asked for one, with no dot.
    stubShell([], mine(0, null));
    const third = renderApp(<AppShell>page</AppShell>);
    await waitFor(() => {
      expect(row().textContent).toBe('Public canvasAdd your pane');
    });
    expect(row().dataset['wallNav']).toBe('quiet');
    // Folded to icons, the globe keeps its name and carries a dot.
    await userEvent.click(screen.getByRole('button', { name: 'Collapse the side menu' }));
    const rail = within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', {
      name: 'Public canvas',
    });
    expect(rail.getAttribute('href')).toBe('/wall/mine');
    expect(rail.querySelector('span[aria-hidden="true"].bg-accent')).not.toBeNull();
    expect(
      within(screen.getByRole('navigation', { name: 'Main' }))
        .getByRole('link', { name: 'Gallery' })
        .querySelector('span.bg-accent'),
    ).toBeNull();
    third.unmount();
    window.localStorage.clear();
  });

  it('TC-RF-016 the account menu holds this month’s calls and links to Invite friends, right under Usage', async () => {
    stubShell();
    renderApp(<AppShell>page</AppShell>);
    await userEvent.click(await screen.findByRole('button', { name: /Account menu for/ }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByRole('meter', { name: 'Proxy calls' })).toBeTruthy();
    const invite = within(menu).getByRole('menuitem', { name: 'Invite friends' });
    expect(invite.getAttribute('href')).toBe('/invite');
    const labels = within(menu)
      .getAllByRole('menuitem')
      .map((a) => a.textContent);
    expect(labels).toEqual(['Settings', 'Usage', 'Invite friends', 'Sign out', 'Delete account…']);
  });

  it('collapses to a strip of icons, remembers it, and opens again', async () => {
    stubShell();
    const first = renderApp(<AppShell>page</AppShell>);
    await userEvent.click(screen.getByRole('button', { name: 'Collapse the side menu' }));
    const rail = screen.getByRole('navigation', { name: 'Main' });
    // Icons carry their names; the canvases list is gone.
    expect(within(rail).getByRole('link', { name: 'Gallery' }).getAttribute('href')).toBe(
      '/gallery',
    );
    expect(within(rail).queryByRole('list', { name: 'Canvases' })).toBeNull();
    expect(await within(rail).findByRole('button', { name: /Account menu for ada@/ })).toBeTruthy();
    first.unmount();

    // A new page load starts collapsed.
    renderApp(<AppShell>page</AppShell>);
    expect(screen.queryByRole('button', { name: 'Collapse the side menu' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'New canvas' }));
    expect(screen.getByRole('dialog', { name: 'New canvas' })).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Open the side menu' }));
    expect(await screen.findByRole('list', { name: 'Canvases' })).toBeTruthy();
    expect(window.localStorage.getItem('dp.sidebar')).toBeNull();
  });

  it('TC-PN-028 a page that asks for room gets the strip of icons, for that visit only (OQ-116, screen 11)', async () => {
    function Editor() {
      useSidebarOutOfTheWay();
      return <p>editor</p>;
    }
    stubShell();
    window.localStorage.removeItem('dp.sidebar');
    const editing = renderApp(
      <AppShell>
        <Editor />
      </AppShell>,
    );
    // Collapsed by the page, not by the user's choice.
    expect(await screen.findByRole('button', { name: 'Open the side menu' })).toBeTruthy();
    expect(window.localStorage.getItem('dp.sidebar')).toBeNull();
    // Opening it there works, and is not remembered as a choice either.
    await userEvent.click(screen.getByRole('button', { name: 'Open the side menu' }));
    expect(screen.getByRole('button', { name: 'Collapse the side menu' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Collapse the side menu' }));
    expect(window.localStorage.getItem('dp.sidebar')).toBeNull();
    editing.unmount();

    // Any other page shows the menu as the user left it: open.
    renderApp(<AppShell>page</AppShell>);
    expect(screen.getByRole('button', { name: 'Collapse the side menu' })).toBeTruthy();
  });

  it('TC-GS-013 "Shared with you" appears once something is shared, with how many are new (FR-20.4)', async () => {
    stubShell();
    const empty = renderApp(<Sidebar onNewCanvas={vi.fn()} />);
    expect(await screen.findByRole('link', { name: /Work/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Shared with you/ })).toBeNull();
    empty.unmount();

    const share = {
      id: ids.canvasC,
      kind: 'people',
      canvasName: 'Ops',
      ownerEmail: 'dana@example.com',
      keys: 'owner',
      paused: false,
    };
    nav.pathname = `/s/${ids.canvasC}`;
    stubShell([
      { ...share, isNew: true },
      { ...share, id: ids.canvasB, isNew: false },
    ]);
    renderApp(<Sidebar onNewCanvas={vi.fn()} />);
    const link = await screen.findByRole('link', { name: 'Shared with you 1 new' });
    expect(link.getAttribute('href')).toBe('/shared');
    // A canvas shared with the user is under it.
    expect(link.getAttribute('aria-current')).toBe('page');
  });

  it('the account menu signs out', async () => {
    const calls = stubShell();
    renderApp(<AppShell>page</AppShell>);
    await userEvent.click(await screen.findByRole('button', { name: /Account menu for/ }));
    expect(screen.getByRole('menuitem', { name: 'Settings' }).getAttribute('href')).toBe(
      '/account',
    );
    expect(screen.getByRole('menuitem', { name: 'Delete account…' }).getAttribute('href')).toBe(
      '/account/details#delete',
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    await waitFor(() => {
      expect(session.leaveForSignIn).toHaveBeenCalledOnce();
    });
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/v1/auth/logout')).toBe(true);
  });

  it('New canvas creates one and opens it', async () => {
    const calls = stubShell();
    renderApp(<AppShell>page</AppShell>);
    await userEvent.click(screen.getByRole('button', { name: 'New canvas' }));
    const dialog = screen.getByRole('dialog', { name: 'New canvas' });
    await userEvent.type(within(dialog).getByLabelText('Name'), '  Team  ');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create canvas' }));
    await waitFor(() => {
      expect(nav.push).toHaveBeenCalledWith(`/c/${ids.canvasC}`);
    });
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/v1/canvases')?.body).toEqual({
      name: 'Team',
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('TC-LY-019 New canvas can make a Board (FR-03.7)', async () => {
    const calls = stubShell();
    renderApp(<AppShell>page</AppShell>);
    await userEvent.click(screen.getByRole('button', { name: 'New canvas' }));
    const dialog = screen.getByRole('dialog', { name: 'New canvas' });
    expect(within(dialog).getByRole('radio', { name: 'Dashboard' })).toHaveProperty(
      'checked',
      true,
    );
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Ops');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Board' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create canvas' }));
    await waitFor(() => {
      expect(nav.push).toHaveBeenCalledWith(`/c/${ids.canvasC}`);
    });
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/v1/canvases')?.body).toEqual({
      name: 'Ops',
      kind: 'board',
    });
  });

  it('TC-CV-011 New canvas is in the shared frame: an example in the name field, and Cancel and Create canvas in one bar (OQ-123)', async () => {
    stubShell();
    renderApp(<AppShell>page</AppShell>);
    await userEvent.click(screen.getByRole('button', { name: 'New canvas' }));
    const dialog = screen.getByRole('dialog', { name: 'New canvas' });
    expect(within(dialog).getByLabelText<HTMLInputElement>('Name').placeholder).toBe(
      'For example, Home',
    );
    // On a wide screen both kinds say what they are.
    expect(within(dialog).getByText(/^A grid that fits your screen\./u).hidden).toBe(false);
    expect(within(dialog).getByText(/^An endless dotted canvas\./u).hidden).toBe(false);
    const bar = within(dialog).getByRole('button', { name: 'Create canvas' }).parentElement;
    expect(
      within(bar ?? dialog)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Cancel', 'Create canvas']);
  });

  it('TC-CV-011 under 640px the two kinds are slim rows, with only the chosen kind’s line on screen (OQ-123)', async () => {
    const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: query === NARROW_DIALOG,
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    );
    const onChange = vi.fn();
    renderApp(<KindPicker value="dashboard" onChange={onChange} compact="narrow" />);
    expect(screen.getByText(/^A grid that fits your screen\./u).hidden).toBe(false);
    const boardLine = screen.getByText(/^An endless dotted canvas\./u);
    expect(boardLine.hidden).toBe(true);
    // The radio is still described by its own line, and choosing it is passed on.
    const board = screen.getByRole('radio', { name: 'Board' });
    expect(board.getAttribute('aria-describedby')).toBe(boardLine.id);
    await userEvent.click(board);
    expect(onChange).toHaveBeenCalledWith('board');
    matchMedia.mockRestore();
  });

  it('New canvas shows the api error (e.g. the canvas limit) and can be cancelled', async () => {
    stubApi({
      'GET /api/v1/canvases': { status: 200, body: THREE },
      'GET /api/v1/me': { status: 200, body: meBody() },
      'POST /api/v1/canvases': {
        status: 409,
        body: problem(409, 'LIMIT_REACHED', 'You can have at most 20 canvases.'),
      },
    });
    renderApp(<AppShell>page</AppShell>);
    await userEvent.click(screen.getByRole('button', { name: 'New canvas' }));
    const dialog = screen.getByRole('dialog', { name: 'New canvas' });
    // Blank names are not sent.
    await userEvent.type(within(dialog).getByLabelText('Name'), '   ');
    fireEvent.submit(within(dialog).getByRole('button', { name: 'Create canvas' }));
    await userEvent.type(within(dialog).getByLabelText('Name'), 'One more');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create canvas' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'You can have at most 20 canvases.',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('under 768px a menu button opens the sidebar as a dialog; following a link closes it', async () => {
    nav.pathname = `/c/${ids.canvasA}`;
    stubShell();
    renderApp(<AppShell>page</AppShell>);
    const open = screen.getByRole('button', { name: 'Open menu' });
    await userEvent.click(open);
    const menu = screen.getByRole('dialog', { name: 'Menu' });
    const home = await within(menu).findByRole('link', { name: /Home/ });
    expect(home.getAttribute('aria-current')).toBe('page');
    fireEvent.click(within(menu).getByRole('link', { name: 'Keys' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Menu' })).toBeNull();
    });

    await userEvent.click(open);
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Menu' })).getByRole('button', {
        name: 'New canvas',
      }),
    );
    expect(screen.queryByRole('dialog', { name: 'Menu' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'New canvas' })).toBeTruthy();
  });
});
