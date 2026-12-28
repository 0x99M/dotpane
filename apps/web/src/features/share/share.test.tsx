// @vitest-environment happy-dom
// TC-SH-001 (the picture's layout), TC-SH-002 (the Share dialog) and TC-SH-003 (the one-time tip):
// FR-16.1–16.5. Drawing needs a real browser (TC-E2E-050); here, the layout and the choices.
import type { FrameHost } from '@dotpane/frame-host';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderApp, setupDom, stubApi } from '../../test/render.tsx';
import {
  layoutPicture,
  paintPicture,
  type PicturePane,
  readPalette,
  SHAPES,
  snapshotScale,
} from './compose.ts';
import { postTargets, ShareDialog, type SharePane } from './ShareDialog.tsx';
import { ShareTip, TIP_MIN_PANES } from './ShareTip.tsx';

setupDom();

const PANES: SharePane[] = [
  { id: 'a', name: 'Weather', rect: { x: 0, y: 0, w: 3, h: 4 } },
  { id: 'b', name: 'Revenue', rect: { x: 3, y: 0, w: 5, h: 4 } },
  { id: 'c', name: 'Tasks', rect: { x: 0, y: 4, w: 8, h: 2 } },
];
const pictured = (hidden: string[] = []): PicturePane[] =>
  PANES.map((p) => ({ ...p, hidden: hidden.includes(p.id), image: undefined }));
const OPTIONS = {
  shape: 'wide' as const,
  background: 'glow' as const,
  heading: 'Ops',
  byline: undefined,
  mark: true,
  cellAspect: 1.5,
  cellHeight: 64,
  font: 'sans-serif',
  palette: readPalette({ getPropertyValue: (name: string) => name }),
};

describe('the picture’s layout', () => {
  it('TC-SH-001 fits the panes between the heading and the mark, centred, at their cells', () => {
    const layout = layoutPicture(pictured(), OPTIONS);
    expect([layout.width, layout.height]).toEqual([SHAPES.wide.width, SHAPES.wide.height]);
    const heading = layout.heading;
    const mark = layout.mark;
    expect(heading).toBeDefined();
    expect(mark).toBeDefined();
    const boxes = layout.cards.map((c) => c.box);
    const top = Math.min(...boxes.map((b) => b.y));
    const bottom = Math.max(...boxes.map((b) => b.y + b.h));
    const left = Math.min(...boxes.map((b) => b.x));
    const right = Math.max(...boxes.map((b) => b.x + b.w));
    expect(top).toBeGreaterThanOrEqual((heading?.y ?? 0) + (heading?.h ?? 0));
    expect(bottom).toBeLessThanOrEqual(mark?.y ?? Infinity);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(layout.width);
    // Revenue is 5/3 as wide as Weather and starts where Weather ends.
    const [a, b] = boxes;
    expect((b?.w ?? 0) / (a?.w ?? 1)).toBeCloseTo(5 / 3);
    expect(b?.x).toBeCloseTo((a?.x ?? 0) + (a?.w ?? 0));
  });

  it('TC-SH-001 a pane’s picture fills its card, with no name bar; a pane without one shows its name', () => {
    const drawn: { x: number; y: number; w: number; h: number }[] = [];
    const written: string[] = [];
    // What the test looks at; everything else a canvas does (paths, fills, state) is accepted
    // and ignored.
    const recorder: Record<string, unknown> = {
      drawImage: (_image: unknown, x: number, y: number, w: number, h: number) => {
        drawn.push({ x, y, w, h });
      },
      fillText: (text: string) => {
        written.push(text);
      },
      measureText: (text: string) => ({ width: text.length }),
      createRadialGradient: () => ({ addColorStop: () => undefined }),
      createLinearGradient: () => ({ addColorStop: () => undefined }),
    };
    const ctx = new Proxy(recorder, {
      get: (target, key: string) => target[key] ?? (() => undefined),
      set: () => true,
    }) as unknown as CanvasRenderingContext2D;
    const [first, ...rest] = pictured();
    if (first === undefined) throw new Error('no pane');
    const layout = paintPicture(ctx, [{ ...first, image: {} as CanvasImageSource }, ...rest], {
      ...OPTIONS,
      heading: undefined,
      mark: false,
    });
    const box = layout.cards.find((c) => c.id === first.id)?.box;
    if (box === undefined) throw new Error('no card');
    // The picture covers the whole card: the cell box less the gap round it, nothing kept for a name.
    const gap = 6 * layout.scale;
    expect(drawn).toHaveLength(1);
    expect(drawn[0]?.x).toBeCloseTo(box.x + gap);
    expect(drawn[0]?.y).toBeCloseTo(box.y + gap);
    expect(drawn[0]?.w).toBeCloseTo(box.w - 2 * gap);
    expect(drawn[0]?.h).toBeCloseTo(box.h - 2 * gap);
    // A pane with a picture has no name on it; the ones without say theirs once.
    expect(written).not.toContain(first.name);
    expect(written.sort()).toEqual(rest.map((p) => p.name).sort());
  });

  it('TC-SH-001 a pane left out keeps its space; no heading or mark gives the panes more room', () => {
    const all = layoutPicture(pictured(), OPTIONS);
    const without = layoutPicture(pictured(['a']), OPTIONS);
    expect(without.cards.map((c) => c.id)).toEqual(['b', 'c']);
    expect(without.cards[0]?.box).toEqual(all.cards[1]?.box);
    const bare = layoutPicture(pictured(), { ...OPTIONS, heading: undefined, mark: false });
    expect(bare.heading).toBeUndefined();
    expect(bare.mark).toBeUndefined();
    expect(bare.scale).toBeGreaterThan(all.scale);
    expect(snapshotScale(all)).toBeGreaterThanOrEqual(1);
    expect(snapshotScale({ ...all, scale: 9 })).toBe(3);
  });
});

function frames(snapshot = vi.fn(() => Promise.reject(new Error('no picture')))) {
  const host = { snapshot, state: 'ready' } as unknown as FrameHost;
  return { map: new Map(PANES.map((p) => [p.id, host])), snapshot };
}

const LINK = 'https://app.dotpane.test/i/abcd2345';
const INVITES = {
  link: LINK,
  code: 'abcd2345',
  signupOpen: false,
  signedUp: 0,
  qualified: 0,
  monthsEarned: 0,
  nextIn: 3,
  capReached: false,
  people: [],
};

function dialog(plan: 'free' | 'pro', paneId?: string, f = frames()) {
  stubApi({ 'GET /api/v1/invites': { status: 200, body: INVITES } });
  const rendered = renderApp(
    <ShareDialog
      open
      onOpenChange={() => undefined}
      canvasName="Ops"
      panes={PANES}
      paneId={paneId}
      frames={f.map}
      cellAspect={1.5}
      cellHeight={64}
      plan={plan}
      userName={null}
    />,
  );
  return { ...f, unmount: rendered.unmount };
}

describe('the Share dialog', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('TC-SH-002 asks every pane for its picture with private values hidden by default', async () => {
    const { snapshot } = dialog('free');
    expect(screen.getByRole('dialog', { name: 'Share “Ops”' })).toBeDefined();
    await waitFor(() => {
      expect(snapshot).toHaveBeenCalledTimes(PANES.length);
    });
    expect(snapshot).toHaveBeenCalledWith(expect.objectContaining({ hidePrivate: true }));
    await userEvent.click(screen.getByRole('switch', { name: /Blur private values/ }));
    await waitFor(() => {
      expect(snapshot).toHaveBeenCalledWith(expect.objectContaining({ hidePrivate: false }));
    });
    for (const p of PANES) expect(screen.getByRole('checkbox', { name: p.name })).toBeDefined();
  });

  it('TC-SH-002 on Free the mark stays on; on Pro it can be turned off', async () => {
    const free = dialog('free');
    const locked = screen.getByRole('switch', { name: /Made with Dotpane/ });
    expect((locked as HTMLInputElement).checked).toBe(true);
    expect((locked as HTMLInputElement).disabled).toBe(true);
    screen.getByText('Stays on with Free. Pro and up can turn it off.');
    free.unmount();
    dialog('pro');
    const open = screen.getByRole('switch', { name: /Made with Dotpane/ });
    expect((open as HTMLInputElement).disabled).toBe(false);
    await userEvent.click(open);
    expect((open as HTMLInputElement).checked).toBe(false);
  });

  it('TC-SH-002 one pane: its name, no pane list, only its picture asked for; the name is off by default', async () => {
    const { snapshot } = dialog('pro', 'b');
    expect(screen.getByRole('dialog', { name: 'Share “Revenue”' })).toBeDefined();
    expect(screen.queryByRole('checkbox', { name: 'Weather' })).toBeNull();
    await waitFor(() => {
      expect(snapshot).toHaveBeenCalledTimes(1);
    });
    const name = screen.getByRole('switch', { name: /Show my name/ });
    expect((name as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByRole('textbox', { name: 'Your name' })).toBeNull();
    await userEvent.click(name);
    await userEvent.type(screen.getByRole('textbox', { name: 'Your name' }), 'Mira');
    expect(localStorage.getItem('dp:share-name')).toBe('Mira');
  });
});

describe('the one-time tip', () => {
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('TC-SH-003 shows once three panes keep running, and Not now hides it for good', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ready = { state: 'ready' } as unknown as FrameHost;
    const map = new Map<string, FrameHost>();
    for (let i = 0; i < TIP_MIN_PANES - 1; i++) map.set(String(i), ready);
    const onShare = vi.fn();
    const { unmount } = renderApp(<ShareTip frames={map} onShare={onShare} />);
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(screen.queryByRole('status')).toBeNull();
    map.set('x', ready);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(screen.getByRole('status').textContent).toContain('Your canvas is all set up.');
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(onShare).not.toHaveBeenCalled();
    unmount();
    renderApp(<ShareTip frames={map} onShare={onShare} />);
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('one frame for every way to share (OQ-124)', () => {
  const C = '01930000-0000-7000-8000-0000000000c1';
  function canvasDialog() {
    stubApi({
      'GET /api/v1/invites': { status: 200, body: INVITES },
      [`GET /api/v1/canvases/${C}/people`]: {
        status: 200,
        body: { available: false, maxPeople: 0, share: null },
      },
      [`GET /api/v1/canvases/${C}/share`]: { status: 200, body: { available: true, share: null } },
    });
    const f = frames();
    renderApp(
      <ShareDialog
        open
        onOpenChange={() => undefined}
        canvasName="Ops"
        panes={PANES}
        paneId={undefined}
        frames={f.map}
        cellAspect={1.5}
        cellHeight={64}
        plan="pro"
        userName={null}
        canvasId={C}
      />,
    );
  }

  it('TC-SH-024 the tabs are in the title row, and each tab’s actions are in its bottom bar', async () => {
    canvasDialog();
    const dialogBox = screen.getByRole('dialog', { name: 'Share “Ops”' });
    // The title, then the three ways, then Close: one row.
    const tabs = screen.getByRole('tablist', { name: 'Ways to share' });
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Picture',
      'People',
      'Link',
    ]);
    const title = screen.getByRole('heading', { name: 'Share “Ops”' });
    expect(title.parentElement?.contains(tabs)).toBe(true);
    expect(dialogBox.getAttribute('data-size')).toBe('wide');

    // Picture: its two buttons are together at the bottom, Copy last.
    const copy = screen.getByRole('button', { name: 'Copy picture' });
    expect(
      [...(copy.parentElement?.querySelectorAll('button') ?? [])]
        .map((b) => b.textContent)
        .slice(-2),
    ).toEqual(['Download PNG', 'Copy picture']);
    expect(screen.getByText('Made in your browser. It stays on your device.')).toBeTruthy();

    // Link: one line on what it is, and "Make a link" in the bar.
    await userEvent.click(screen.getByRole('tab', { name: 'Link' }));
    expect(await screen.findByRole('heading', { name: 'Read-only link' })).toBeTruthy();
    expect(screen.getByText(/^Anyone with the link sees this canvas running/u)).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Make a link' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Copy picture' })).toBeNull();

    // People, on a plan without it: the one line and where the plans are.
    await userEvent.click(screen.getByRole('tab', { name: 'People' }));
    expect(await screen.findByRole('heading', { name: 'Share with people' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See plans' }).getAttribute('href')).toBe(
      '/account/plan',
    );
  });

  it('TC-SH-024 one pane is only a picture: no tabs', async () => {
    dialog('pro', PANES[0]?.id);
    expect(await screen.findByRole('button', { name: 'Copy picture' })).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
  });
});

describe('posting the picture', () => {
  it('TC-SH-004 the post text carries the invite link, and the post links use it', async () => {
    dialog('pro');
    // The post is asked for from the bar (OQ-124); until then its text isn't in the way.
    const ask = await screen.findByRole('button', { name: 'Add your invite link' });
    expect(screen.queryByRole('textbox', { name: 'Text for your post' })).toBeNull();
    await userEvent.click(ask);
    expect(screen.queryByRole('button', { name: 'Add your invite link' })).toBeNull();
    const text = screen.getByRole('textbox', { name: 'Text for your post' });
    expect((text as HTMLTextAreaElement).value).toBe(`Ops, made with Dotpane. Make yours: ${LINK}`);
    const x = new URL(screen.getByRole('link', { name: 'Post on X' }).getAttribute('href') ?? '');
    expect(x.searchParams.get('text')).toContain(LINK);
    const li = new URL(
      screen.getByRole('link', { name: 'Post on LinkedIn' }).getAttribute('href') ?? '',
    );
    expect(li.searchParams.get('url')).toBe(LINK);
    await userEvent.clear(text);
    await userEvent.type(text, 'Look {enter}');
    expect(postTargets('Look', LINK)[2]?.href).toBe('mailto:?subject=Dotpane&body=Look');
  });
});
