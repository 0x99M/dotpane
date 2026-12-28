// @vitest-environment happy-dom
// TC-A11Y-016 (OQ-152): light unless this browser's user chose otherwise; the choice is kept in
// this browser's storage and nowhere else; the few lines in the page's <head> follow the same
// rule as the app's own code.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ThemeSwitch } from '../components/shell/ThemeSwitch.tsx';
import { setupDom } from '../test/render.tsx';
import {
  applyTheme,
  isDark,
  readThemeChoice,
  setThemeChoice,
  THEME_KEY,
  THEME_SCRIPT,
  watchDark,
} from './theme.ts';

setupDom();

const root = () => document.documentElement;
/** The device's own setting, as the browser reports it. */
function device(dark: boolean) {
  const listeners = new Set<() => void>();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-color-scheme: dark)' && dark,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }));
  return listeners;
}
/** Runs the <head>'s lines as the browser would. */
const runHeadScript = () => {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call -- the page runs these lines as a script, and so must the test
  new Function(THEME_SCRIPT)();
};

beforeEach(() => {
  window.localStorage.clear();
  delete root().dataset['theme'];
  device(false);
});
afterEach(() => {
  window.localStorage.clear();
  delete root().dataset['theme'];
});

describe('light and dark (OQ-152)', () => {
  it('TC-A11Y-016 light by default; Dark and "Match my device" are remembered in this browser, Light by remembering nothing', () => {
    expect(readThemeChoice()).toBe('light');
    applyTheme();
    expect(root().dataset['theme']).toBeUndefined();

    setThemeChoice('dark');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark');
    expect(root().dataset['theme']).toBe('dark');
    expect(readThemeChoice()).toBe('dark');

    // The device is light: "Match my device" is light, and says so by having no attribute.
    setThemeChoice('system');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('system');
    expect(root().dataset['theme']).toBeUndefined();
    device(true);
    applyTheme();
    expect(root().dataset['theme']).toBe('dark');

    setThemeChoice('light');
    expect(window.localStorage.getItem(THEME_KEY)).toBeNull();
    expect(root().dataset['theme']).toBeUndefined();
    // Anything else in storage is not a choice.
    window.localStorage.setItem(THEME_KEY, 'neon');
    expect(readThemeChoice()).toBe('light');
    expect(document.cookie).toBe('');
    expect(isDark('system', true)).toBe(true);
    expect(isDark('system', false)).toBe(false);
    expect(isDark('light', true)).toBe(false);
  });

  it('TC-A11Y-016 the lines in the <head> set the same theme before anything is drawn, and follow the device and another tab', () => {
    // No inline event handlers, nothing loaded, nothing sent: a few lines on this page alone.
    expect(THEME_SCRIPT).not.toMatch(/fetch|XMLHttpRequest|import\(|cookie|src=/);
    for (const [stored, deviceDark, dark] of [
      [null, false, false],
      [null, true, false],
      ['dark', false, true],
      ['system', false, false],
      ['system', true, true],
      ['neon', true, false],
    ] as const) {
      window.localStorage.clear();
      if (stored !== null) window.localStorage.setItem(THEME_KEY, stored);
      delete root().dataset['theme'];
      device(deviceDark);
      runHeadScript();
      const label = `${String(stored)} on a ${deviceDark ? 'dark' : 'light'} device`;
      expect(root().dataset['theme'] === 'dark', label).toBe(dark);
      // The app's own code agrees with it.
      applyTheme();
      expect(root().dataset['theme'] === 'dark', label).toBe(dark);
    }
    // The device changes while the page is open.
    window.localStorage.setItem(THEME_KEY, 'system');
    const listeners = device(false);
    runHeadScript();
    expect(root().dataset['theme']).toBeUndefined();
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    for (const listener of listeners) listener();
    expect(root().dataset['theme']).toBe('dark');
  });

  it('TC-A11Y-016 the wall window, which the public site shows inside its own page, is never dark', () => {
    window.localStorage.setItem(THEME_KEY, 'dark');
    vi.stubGlobal('location', new URL('https://app.test/wall/window'));
    applyTheme();
    expect(root().dataset['theme']).toBeUndefined();
    runHeadScript();
    expect(root().dataset['theme']).toBeUndefined();
    vi.stubGlobal('location', new URL('https://app.test/wall'));
    applyTheme();
    expect(root().dataset['theme']).toBe('dark');
    vi.unstubAllGlobals();
    expect(THEME_SCRIPT).toContain("location.pathname!=='/wall/window'");
  });

  it('TC-A11Y-016 the switch: three choices, one chosen, by click and by arrow keys', async () => {
    render(<ThemeSwitch full />);
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    const names = () =>
      screen.getAllByRole('radio').map((r) => [r.textContent, r.getAttribute('aria-checked')]);
    expect(group).toBeTruthy();
    expect(names()).toEqual([
      ['Light', 'true'],
      ['Dark', 'false'],
      ['Match my device', 'false'],
    ]);
    await userEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(root().dataset['theme']).toBe('dark');
    expect(names().map(([, on]) => on)).toEqual(['false', 'true', 'false']);
    // Only the chosen one is in the tab order; arrows move the choice and the cursor with it.
    expect(screen.getAllByRole('radio').map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    screen.getByRole('radio', { name: 'Dark' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('system');
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Match my device' }));
    await userEvent.keyboard('{ArrowRight}');
    expect(window.localStorage.getItem(THEME_KEY)).toBeNull();
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark');
  });

  it('TC-A11Y-016 what watches the page is told when it turns dark or light', async () => {
    const seen: boolean[] = [];
    const stop = watchDark((dark) => seen.push(dark));
    setThemeChoice('dark');
    await vi.waitFor(() => {
      expect(seen).toEqual([true]);
    });
    setThemeChoice('light');
    await vi.waitFor(() => {
      expect(seen).toEqual([true, false]);
    });
    stop();
    setThemeChoice('dark');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual([true, false]);
  });
});
