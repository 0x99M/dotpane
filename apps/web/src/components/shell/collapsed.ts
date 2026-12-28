'use client';
// Whether the side menu is collapsed to a strip of icons (OQ-116, screen 3). The choice is
// remembered in this browser; it is a preference, not data, so it lives in localStorage and no
// cookie is set for it.
import { useCallback, useEffect, useSyncExternalStore } from 'react';

const KEY = 'dp.sidebar';
const EVENT = 'dp:sidebar';

// Used only where storage is blocked, so the button still works for this page load.
let unsaved = false;

// The pane editor asks for room (OQ-116, screen 11): while it is open the menu is a strip of
// icons whatever the remembered choice, and opening it there lasts for that visit only.
let roomAskedBy = 0;
let openedMeanwhile = false;

function read(): boolean {
  if (roomAskedBy > 0) return !openedMeanwhile;
  try {
    return window.localStorage.getItem(KEY) === 'collapsed';
  } catch {
    return unsaved;
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** The remembered choice (open on the server and until the page has loaded) and its setter. */
export function useSidebarCollapsed(): [boolean, (next: boolean) => void] {
  const collapsed = useSyncExternalStore(subscribe, read, () => false);
  const set = useCallback((next: boolean) => {
    if (roomAskedBy > 0) {
      openedMeanwhile = !next;
      window.dispatchEvent(new Event(EVENT));
      return;
    }
    try {
      if (next) window.localStorage.setItem(KEY, 'collapsed');
      else window.localStorage.removeItem(KEY);
    } catch {
      unsaved = next;
    }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [collapsed, set];
}

/** Collapses the side menu while the calling page is shown, without changing the choice. */
export function useSidebarOutOfTheWay(): void {
  useEffect(() => {
    roomAskedBy += 1;
    openedMeanwhile = false;
    window.dispatchEvent(new Event(EVENT));
    return () => {
      roomAskedBy -= 1;
      window.dispatchEvent(new Event(EVENT));
    };
  }, []);
}
