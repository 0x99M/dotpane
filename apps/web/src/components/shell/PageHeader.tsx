import type { ReactNode } from 'react';

/** Page title and its actions (UI-BASIC §2). One per page; the title is the page's h1. */
export function PageHeader({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex min-h-16 flex-wrap items-center justify-between gap-3 px-4 pt-5 md:px-6 md:pt-6">
      <h1 className="max-w-full min-w-0 text-[26px] leading-tight font-bold tracking-[-0.035em] break-words md:text-[30px]">
        {title}
      </h1>
      {/* A phone can't fit every action in one row: they wrap rather than leave the screen. */}
      {actions !== undefined && (
        <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>
      )}
    </header>
  );
}
