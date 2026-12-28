'use client';
// OQ-141: a dashboard has no top bar on a computer. Its name and actions go in the side menu
// instead, in this slot, so the panes get the whole height. The slot is a plain element the side
// menu renders; the open canvas draws into it through a portal and finds it with `useCanvasSlot`.
// Only the desktop side menu has one: on a phone the menu is closed most of the time, and the
// canvas keeps its own short bar there.
import { useCallback, useSyncExternalStore } from 'react';

let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/** The side menu's slot, or null where there is none (a phone, a page outside the app's shell). */
export function useCanvasSlot(): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => slot,
    () => null,
  );
}

/** Where the open canvas's name and actions are drawn. Empty on every other page. */
export function CanvasSlot() {
  const ref = useCallback((el: HTMLDivElement | null) => {
    slot = el;
    for (const notify of listeners) notify();
  }, []);
  return <div ref={ref} data-canvas-slot="" />;
}
