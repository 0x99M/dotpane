'use client';
// Anything a page throws while rendering lands here instead of a blank screen (OQ-116, screen
// 21): what happened in plain words, that nothing was lost, and two ways on.
import { Button, buttonClasses } from '../components/ui/Button.tsx';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="dp-dots flex min-h-screen items-center justify-center p-4">
      <section
        role="alert"
        className="flex w-full max-w-md flex-col items-start gap-3 rounded-card bg-surface p-7 shadow-card"
      >
        <p aria-hidden="true" className="text-4xl font-extrabold tracking-tight text-border-strong">
          :(
        </p>
        <h1 className="text-2xl font-extrabold tracking-tight">This page didn’t load</h1>
        <p className="text-sm text-muted">
          Nothing was lost. Try again; if it keeps happening, tell us at{' '}
          <a href="mailto:support@dotpane.com" className="font-bold text-text underline">
            support@dotpane.com
          </a>
          .
        </p>
        <div className="mt-1 flex flex-wrap gap-2">
          <Button variant="primary" onClick={reset}>
            Try again
          </Button>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a full load on purpose: the app's own navigation may be what failed */}
          <a href="/" className={buttonClasses('secondary')}>
            Go home
          </a>
        </div>
      </section>
    </main>
  );
}
