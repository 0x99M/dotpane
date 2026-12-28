'use client';
// LR-34: a shared canvas (a read-only link or one shared with people) says it is a Dotpane
// user's, not Dotpane's, warns against typing a password or key into it, and offers a way to
// report it. The report is an email the visitor sends themselves, with the page's address.
// Also here: what a shared canvas shows when something is in the way (OQ-116, screen 20).
import { useEffect, useState } from 'react';

import { buttonClasses } from '../../components/ui/Button.tsx';

export const REPORT_ADDRESS = 'support@dotpane.com';

export function reportHref(pageUrl: string): string {
  const subject = 'Report a shared canvas';
  const body = `This shared canvas breaks the rules:\n${pageUrl}\n\nWhat's wrong:\n`;
  return `mailto:${REPORT_ADDRESS}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export function SharedNotice({
  lead = 'Made by a Dotpane user, not by Dotpane.',
  className = '',
}: {
  /** Whose canvas this is, in the page's own words (OQ-116, screen 20). */
  lead?: string;
  className?: string;
}) {
  // The address is read in the browser, so the server render has a plain link first.
  const [href, setHref] = useState(`mailto:${REPORT_ADDRESS}`);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the page's own address, once
    setHref(reportHref(window.location.href));
  }, []);
  return (
    <p className={`text-xs text-muted ${className}`}>
      {lead} Never type a password or key into a pane here.{' '}
      <a className="font-bold text-text underline" href={href}>
        Report it
      </a>
    </p>
  );
}

/** Something stands between the viewer and the canvas: what, why, and one way on. */
export function InTheWay({
  mark,
  title,
  text,
  action,
}: {
  mark: string;
  title: string;
  text: string;
  action?: { label: string; href: string; primary?: boolean };
}) {
  return (
    <section
      role="status"
      className="flex max-w-xl items-start gap-4 rounded-card bg-surface p-5 shadow-card md:p-6"
    >
      <span
        aria-hidden="true"
        className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-muted text-base font-extrabold text-muted"
      >
        {mark}
      </span>
      <div className="flex min-w-0 flex-col items-start gap-1.5">
        <h2 className="text-lg font-extrabold">{title}</h2>
        <p className="text-sm text-muted">{text}</p>
        {action !== undefined && (
          // A plain link: some of these lead out of the app, or to a page that must load afresh.
          <a
            href={action.href}
            className={`${buttonClasses(action.primary === true ? 'primary' : 'secondary', 'sm')} mt-1.5`}
          >
            {action.label}
          </a>
        )}
      </div>
    </section>
  );
}
