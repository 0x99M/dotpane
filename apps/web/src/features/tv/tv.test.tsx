// @vitest-environment happy-dom
// TC-TV-001…004 (FR-18): TV mode's fit, its page (controls, wake lock, reloads) and the reload of
// a stopped pane. The whole flow in browsers is TC-E2E-055.
import { act, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderApp, setupDom } from '../../test/render.tsx';
import { useAutoReload } from '../canvas/PaneCard.tsx';
import { fitCanvas, TV_MAX_BOARD_SCALE } from './fit.ts';
import { TV_IDLE_MS, TV_RELOAD_MS, TV_RETRY_MS, TvShell } from './TvShell.tsx';

setupDom();

describe('fitting a canvas to the screen (FR-18.1)', () => {
  const r = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

  it('TC-TV-001 a dashboard fills the width: a short one is enlarged and centred, a tall one scaled down', () => {
    const short = fitCanvas({
      kind: 'dashboard',
      columns: 12,
      cellHeight: 64,
      rects: [r(0, 0, 4, 3), r(4, 0, 8, 5)],
      viewport: { width: 1200, height: 800 },
    });
    // Laid out as on a 960 px screen and enlarged to 1200: no narrower than a dashboard is
    // drawn for, even though 2.5× would fill the height.
    expect(short.scale).toBe(1.25);
    expect(short.content).toEqual({ width: 960, height: 320 });
    expect(short.content.width * short.scale).toBe(1200);
    // Centred in what is left.
    expect(short.position).toEqual({ left: 0, top: 200 });

    // A screen no wider than that layout is never enlarged.
    const narrow = fitCanvas({
      kind: 'dashboard',
      columns: 12,
      cellHeight: 64,
      rects: [r(0, 0, 4, 3)],
      viewport: { width: 900, height: 800 },
    });
    expect(narrow.scale).toBe(1);
    expect(narrow.dims.cellWidth).toBe(75);

    const tall = fitCanvas({
      kind: 'dashboard',
      columns: 12,
      cellHeight: 64,
      rects: [r(0, 0, 12, 10), r(0, 10, 6, 10)],
      viewport: { width: 1200, height: 640 },
    });
    expect(tall.scale).toBe(0.5);
    // Twice as wide before scaling: exactly the screen's width after.
    expect(tall.content.width * tall.scale).toBe(1200);
    expect(tall.content.height * tall.scale).toBe(640);
    expect(tall.position).toEqual({ left: 0, top: 0 });
  });

  it('TC-TV-001 a board is moved to its top-left pane, scaled to fit both ways and centred; a small one is enlarged, to a limit', () => {
    const fit = fitCanvas({
      kind: 'board',
      columns: 12,
      cellHeight: 64,
      rects: [r(-3, -2, 4, 2), r(10, 5, 4, 3)],
      viewport: { width: 1920, height: 1080 },
    });
    expect(fit.offset).toEqual({ x: -3, y: -2 });
    expect(fit.content.width).toBe(17 * fit.dims.cellWidth);
    expect(fit.content.height).toBe(10 * 64);
    // 1632 × 640 on 1920 × 1080: enlarged until the width is full, the height centred.
    expect(fit.scale).toBeGreaterThan(1);
    expect(Math.round(fit.content.width * fit.scale)).toBe(1920);
    expect(fit.content.height * fit.scale).toBeLessThanOrEqual(1080);
    expect(fit.position.left).toBe(0);
    expect(fit.position.top).toBeCloseTo((1080 - 640 * fit.scale) / 2);

    // Larger than the screen: scaled down, as before.
    const big = fitCanvas({
      kind: 'board',
      columns: 12,
      cellHeight: 64,
      rects: [r(0, 0, 40, 30)],
      viewport: { width: 1920, height: 1080 },
    });
    expect(big.scale).toBeLessThan(1);
    expect(big.content.height * big.scale).toBeLessThanOrEqual(1080);

    // One small pane isn't blown up to the whole wall.
    const one = fitCanvas({
      kind: 'board',
      columns: 12,
      cellHeight: 64,
      rects: [r(0, 0, 2, 2)],
      viewport: { width: 3840, height: 2160 },
    });
    expect(one.scale).toBe(TV_MAX_BOARD_SCALE);
    expect(one.position.left).toBeGreaterThan(0);
    expect(one.position.top).toBeGreaterThan(0);

    // Empty and unmeasured: no division by zero.
    const empty = fitCanvas({
      kind: 'dashboard',
      columns: 12,
      cellHeight: 64,
      rects: [],
      viewport: { width: 0, height: 0 },
    });
    expect(Number.isFinite(empty.scale)).toBe(true);
  });
});

describe('the TV page (FR-18.2)', () => {
  let request: ReturnType<typeof vi.fn>;
  let release: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    release = vi.fn(() => Promise.resolve());
    request = vi.fn(() => Promise.resolve({ release }));
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, 'wakeLock');
  });

  it('TC-TV-002 hides its controls and the pointer when idle; any movement brings them back', () => {
    renderApp(
      <TvShell name="Office" exitHref="/c/1" reload={vi.fn()}>
        <p>panes</p>
      </TvShell>,
    );
    const controls = screen.getByTestId('tv-controls');
    expect(controls.className).toContain('opacity-100');
    // At the bottom centre, where they cover no pane's corner.
    expect(controls.className).toContain('bottom-4');
    expect(controls.className).toContain('left-1/2');
    expect(screen.getByRole('link', { name: 'Exit TV mode' }).getAttribute('href')).toBe('/c/1');
    act(() => {
      vi.advanceTimersByTime(TV_IDLE_MS);
    });
    expect(controls.className).toContain('opacity-0');
    expect(screen.getByRole('main', { name: 'Office' }).parentElement?.className).toContain(
      'cursor-none',
    );
    // A layer over the panes catches the movement a pane's frame would otherwise swallow.
    const layer = screen.getByTestId('tv-wake');
    act(() => {
      layer.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
    });
    expect(controls.className).toContain('opacity-100');
    expect(screen.queryByTestId('tv-wake')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(TV_IDLE_MS);
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    });
    expect(controls.className).toContain('opacity-100');
  });

  it('TC-TV-007 Night gives a dark background, remembered on this screen; a note shows while the network is down (OQ-116)', () => {
    window.localStorage.clear();
    const first = renderApp(
      <TvShell name="Office" exitHref="/c/1" reload={vi.fn()}>
        <p>panes</p>
      </TvShell>,
    );
    const page = () => {
      const element = screen.getByRole('main', { name: 'Office' }).parentElement;
      if (element === null) throw new Error('the TV page is missing');
      return element;
    };
    const night = screen.getByRole('button', { name: 'Night' });
    expect(night.getAttribute('aria-pressed')).toBe('false');
    expect(page().className).toContain('bg-bg');
    act(() => {
      night.click();
    });
    expect(night.getAttribute('aria-pressed')).toBe('true');
    expect(page().className).toContain('bg-picture-night');
    expect(window.localStorage.getItem('dp.tv.night')).toBe('1');
    first.unmount();

    // The next time TV mode opens on this screen it is still night; and it can be switched off.
    renderApp(
      <TvShell name="Office" exitHref="/c/1" reload={vi.fn()}>
        <p>panes</p>
      </TvShell>,
    );
    expect(page().className).toContain('bg-picture-night');
    act(() => {
      screen.getByRole('button', { name: 'Night' }).click();
    });
    expect(page().className).toContain('bg-bg');
    expect(window.localStorage.getItem('dp.tv.night')).toBeNull();

    // No connection: said in the corner, and gone when it is back.
    expect(screen.queryByRole('status')).toBeNull();
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByRole('status').textContent).toBe('No connection. Trying again…');
    onLine.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByRole('status')).toBeNull();
    onLine.mockRestore();
  });

  it('TC-TV-003 keeps the screen awake, asks again when shown, and reloads every few hours and when back online', async () => {
    const reload = vi.fn();
    const view = renderApp(
      <TvShell name="Office" exitHref="/c/1" reload={reload}>
        <p>panes</p>
      </TvShell>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledWith('screen');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(request).toHaveBeenCalledTimes(2);
    // LR-79: each reload first checks the app answers.
    let up = true;
    const health = vi.fn(() => Promise.resolve(new Response(null, { status: up ? 200 : 503 })));
    vi.stubGlobal('fetch', health);
    const settle = () =>
      act(async () => {
        for (let i = 0; i < 5; i++) await Promise.resolve();
      });
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(TV_RELOAD_MS);
    });
    await settle();
    expect(reload).toHaveBeenCalledTimes(2);
    expect(health).toHaveBeenCalledWith('/api/healthz', { cache: 'no-store' });
    // While the app doesn't answer, it waits and asks again instead of reloading into an error.
    up = false;
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await settle();
    expect(reload).toHaveBeenCalledTimes(2);
    up = true;
    act(() => {
      vi.advanceTimersByTime(TV_RETRY_MS);
    });
    await settle();
    expect(reload).toHaveBeenCalledTimes(3);
    view.unmount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(release).toHaveBeenCalled();
  });
});

describe('a stopped pane in TV mode (FR-18.3)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('TC-TV-004 is reloaded after the delay, unless it recovers first; never without a delay', () => {
    const reload = vi.fn();
    interface Props {
      stopped: string | undefined;
      after: number | undefined;
    }
    const first: Props = { stopped: 'boom', after: 60_000 };
    const { rerender } = renderHook(
      ({ stopped, after }: Props) => {
        useAutoReload(stopped, after, reload);
      },
      { initialProps: first },
    );
    vi.advanceTimersByTime(59_999);
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(reload).toHaveBeenCalledTimes(1);
    rerender({ stopped: 'again', after: 60_000 });
    rerender({ stopped: undefined, after: 60_000 });
    vi.advanceTimersByTime(120_000);
    expect(reload).toHaveBeenCalledTimes(1);
    rerender({ stopped: 'boom', after: undefined });
    vi.advanceTimersByTime(120_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
