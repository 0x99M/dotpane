'use client';
// Modal dialog on Radix: focus is trapped while open and returns on close to whatever had it
// when the dialog opened (Radix only knows its own Trigger, and these dialogs are opened from
// anywhere); Escape and the close button dismiss it (UI-BASIC §1).
import { Dialog as D } from 'radix-ui';
import type { ReactNode } from 'react';

import { cx } from './cx.ts';
import { IconButton } from './IconButton.tsx';
import { useReturnFocus } from './useReturnFocus.ts';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  /**
   * Buttons, right-aligned under the content. In a dialog with a ruled title row (`ruled`, or a
   * `lead`) they are its bottom bar, which stays in view.
   */
  footer?: ReactNode;
  /**
   * 'medium' for a dialog with a row of four buttons (a pane's options); 'wide' for one with a
   * preview beside its options. In the 'browser' layout, 'wide' is the smaller of its two sizes
   * (the Share dialog; OQ-124).
   */
  size?: 'default' | 'medium' | 'wide';
  /**
   * 'browser' for a dialog that is a place to look through (Add pane; OQ-120): larger, its
   * content reaches the edges under a ruled title row, and under 768px it fills the screen.
   */
  layout?: 'padded' | 'browser';
  /** Sits in the title row, between the title and Close (the browser's search). */
  titleBeside?: ReactNode;
  /**
   * A picture of what the dialog is about (a pane's options; OQ-121), before the title. With
   * one, the description sits under the title and the row is ruled off from the content.
   */
  lead?: ReactNode;
  /** Rules the title row off from the content, as a picture does, where there is none. */
  ruled?: boolean;
  /**
   * A short line under the title in a ruled title row, where the description is long enough to
   * belong in the content: which step this is, or whose pane.
   */
  titleNote?: ReactNode;
}

/**
 * A dialog's bottom bar (OQ-121, OQ-122): ruled off, reaching the dialog's edges, and staying at
 * the bottom edge when the content is taller than the window, so its buttons are never out of
 * view. The last thing in a padded dialog; a form's own last child where the buttons submit it.
 */
export function DialogBar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky -bottom-7 -mx-7 mt-1 -mb-7 flex flex-wrap items-center gap-1 border-t border-border bg-surface py-3.5 pr-5 pl-4">
      {children}
    </div>
  );
}

/**
 * The bottom bar of a dialog in the 'browser' layout, whose content already reaches the edges:
 * ruled off, and outside whatever scrolls above it. The last child of a column that fills the
 * dialog.
 */
export function FlushBar({ children }: { children: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border px-4 py-3 md:px-5 md:py-3.5">
      {children}
    </div>
  );
}

/**
 * A quiet action in a dialog's bar: an icon and a word, with less padding than a button, so
 * several fit in one row beside the one that finishes.
 */
export const QUIET_ACTION =
  'inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-pill px-2.5 text-[13px] font-bold whitespace-nowrap transition-colors hover:bg-surface-muted';

const FRAME = {
  padded:
    'top-1/2 left-1/2 max-h-[calc(100vh-32px)] w-[min(32rem,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-dialog p-7 data-[size=medium]:w-[min(38rem,calc(100vw-32px))] data-[size=wide]:w-[min(70rem,calc(100vw-32px))]',
  browser:
    'overflow-hidden max-md:inset-0 md:top-1/2 md:left-1/2 md:h-[min(780px,calc(100vh-32px))] md:w-[min(76rem,calc(100vw-32px))] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-dialog md:data-[size=wide]:h-[min(700px,calc(100vh-32px))] md:data-[size=wide]:w-[min(65rem,calc(100vw-32px))]',
};

// With a picture: the row reaches the dialog's edges (its padding is 28px) and is ruled off.
const LED_ROW =
  '-mx-7 -mt-7 mb-1 flex shrink-0 items-center gap-3.5 border-b border-border py-5 pr-5 pl-7';

const TITLE_ROW = {
  padded: 'flex items-start justify-between gap-4',
  browser:
    'flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b border-border px-4 py-3 md:h-20 md:flex-nowrap md:py-0 md:pr-5 md:pl-7',
};

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = 'default',
  layout = 'padded',
  titleBeside,
  lead,
  ruled = false,
  titleNote,
}: DialogProps) {
  const returnFocus = useReturnFocus();
  const led = lead !== undefined || ruled || titleNote !== undefined;
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <D.Content
          className={cx('fixed z-50 flex flex-col bg-surface shadow-overlay', FRAME[layout])}
          data-size={size}
          {...(description === undefined ? { 'aria-describedby': undefined } : {})}
          {...returnFocus}
          onOpenAutoFocus={(event) => {
            returnFocus.onOpenAutoFocus(event);
            // A browser's first field is its search: on a touch screen, focusing it would raise
            // the keyboard over what there is to look through, so the dialog itself takes focus.
            if (layout !== 'browser' || !window.matchMedia('(pointer: coarse)').matches) return;
            event.preventDefault();
            if (event.target instanceof HTMLElement) event.target.focus();
          }}
        >
          <div className={led ? LED_ROW : TITLE_ROW[layout]}>
            {lead}
            {!led ? (
              <D.Title className="shrink-0 text-xl font-bold">{title}</D.Title>
            ) : (
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <D.Title className="text-xl leading-snug font-extrabold tracking-[-0.02em] [overflow-wrap:anywhere]">
                  {title}
                </D.Title>
                {titleNote !== undefined && <p className="text-[13px] text-muted">{titleNote}</p>}
                {description !== undefined && lead !== undefined && titleNote === undefined && (
                  <D.Description className="text-[13px] text-muted">{description}</D.Description>
                )}
              </div>
            )}
            {titleBeside !== undefined && (
              <div className="min-w-0 max-md:order-last max-md:basis-full md:flex-1">
                {titleBeside}
              </div>
            )}
            <D.Close asChild>
              <IconButton
                label="Close"
                icon="close"
                className={layout === 'browser' ? '-mr-2' : led ? '' : '-mt-2 -mr-3'}
              />
            </D.Close>
          </div>
          {description !== undefined && (lead === undefined || titleNote !== undefined) && (
            <D.Description className="text-sm text-muted">{description}</D.Description>
          )}
          {children}
          {footer !== undefined &&
            (led ? (
              <DialogBar>
                <span className="flex-1" />
                {footer}
              </DialogBar>
            ) : (
              <div className="flex flex-wrap justify-end gap-2 pt-1">{footer}</div>
            ))}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
