'use client';
// Light and dark (OQ-152). The app is light unless this browser's user chose Dark or "Match my
// device". The choice lives in this browser's storage (`dp.theme`), never in a cookie and never
// on the server: `dark`, `system`, or nothing for light. `data-theme="dark"` on <html> is what
// the stylesheet reads (styles/tokens.css); "Match my device" is settled here, so the
// stylesheet has one dark block and not two.
//
// lib/theme-script.ts holds the same rule as a few lines of plain script for the page's <head>,
// apart from this file, which is the browser's alone (the layout is rendered on the server).
import { useSyncExternalStore } from 'react';

import { ALWAYS_LIGHT, DEVICE_DARK, THEME_KEY } from './theme-script.ts';

export { THEME_KEY, THEME_SCRIPT } from './theme-script.ts';

export type ThemeChoice = 'light' | 'dark' | 'system';

export const THEME_EVENT = 'dp:theme';

export function readThemeChoice(): ThemeChoice {
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    return stored === 'dark' || stored === 'system' ? stored : 'light';
  } catch {
    // Storage switched off: light, and nothing to remember.
    return 'light';
  }
}

export const isDark = (choice: ThemeChoice, deviceDark: boolean): boolean =>
  choice === 'dark' || (choice === 'system' && deviceDark);

/** Sets or clears `data-theme` on <html> from the stored choice and the device. */
export function applyTheme(): void {
  const dark =
    window.location.pathname !== ALWAYS_LIGHT &&
    isDark(readThemeChoice(), window.matchMedia(DEVICE_DARK).matches);
  if (dark) document.documentElement.dataset['theme'] = 'dark';
  else delete document.documentElement.dataset['theme'];
}

export function setThemeChoice(choice: ThemeChoice): void {
  try {
    if (choice === 'light') window.localStorage.removeItem(THEME_KEY);
    else window.localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Not kept, but this page still changes.
  }
  applyTheme();
  window.dispatchEvent(new Event(THEME_EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(THEME_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(THEME_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** The stored choice, and the way to change it. On the server and before hydration: light. */
export function useThemeChoice(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const choice = useSyncExternalStore<ThemeChoice>(subscribe, readThemeChoice, () => 'light');
  return [choice, setThemeChoice];
}

/** Is the page dark right now? Follows the switch, another tab's switch and the device. */
export function watchDark(onChange: (dark: boolean) => void): () => void {
  const read = () => document.documentElement.dataset['theme'] === 'dark';
  const observer = new MutationObserver(() => {
    onChange(read());
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => {
    observer.disconnect();
  };
}
