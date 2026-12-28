'use client';
import { type FocusEvent, useRef } from 'react';

/**
 * Handlers for a Radix Dialog.Content opened without its own Trigger: remember what had focus
 * when it opened and focus it again on close (UI-BASIC §1).
 *
 * A field with `autoFocus` takes focus while the dialog mounts, before Radix's open hook runs,
 * so the element focused at that point may already be inside the dialog. The opener is then the
 * element that first focus event came from (TC-A11Y-009: otherwise focus fell to <body>, where
 * Safari's Tab no longer moves).
 */
export function useReturnFocus() {
  const target = useRef<HTMLElement | null>(null);
  return {
    onFocusCapture: (event: FocusEvent<HTMLElement>) => {
      const from = event.relatedTarget;
      if (
        target.current === null &&
        from instanceof HTMLElement &&
        !event.currentTarget.contains(from)
      )
        target.current = from;
    },
    onOpenAutoFocus: (event: Event) => {
      const active = document.activeElement;
      const content = event.target instanceof Node ? event.target : null;
      if (active instanceof HTMLElement && content?.contains(active) !== true)
        target.current = active;
    },
    onCloseAutoFocus: (event: Event) => {
      const element = target.current;
      target.current = null;
      if (element?.isConnected !== true) return;
      event.preventDefault();
      element.focus();
    },
  };
}
