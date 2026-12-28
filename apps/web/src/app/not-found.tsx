import Link from 'next/link';

import { buttonClasses } from '../components/ui/Button.tsx';

/** A page that isn't there (OQ-116, screen 21): plain words and one way on. */
export default function NotFound() {
  return (
    <main className="dp-dots flex min-h-screen items-center justify-center p-4">
      <section className="flex w-full max-w-md flex-col items-start gap-3 rounded-card bg-surface p-7 shadow-card">
        <p aria-hidden="true" className="text-4xl font-extrabold tracking-tight text-border-strong">
          404
        </p>
        <h1 className="text-2xl font-extrabold tracking-tight">We can’t find that page</h1>
        <p className="text-sm text-muted">It doesn’t exist, or it belongs to someone else.</p>
        <Link href="/" className={`${buttonClasses('primary')} mt-1`}>
          Go to your canvases
        </Link>
      </section>
    </main>
  );
}
