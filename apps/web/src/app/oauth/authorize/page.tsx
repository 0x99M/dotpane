import type { Metadata } from 'next';
import { Suspense } from 'react';

import { ConsentView } from '../../../features/oauth/ConsentView.tsx';

export const metadata: Metadata = { title: 'Allow an AI agent', robots: { index: false } };

/** FR-14.6: the OAuth consent page an AI agent sends the user to (TDD §5.6). */
export default function AuthorizePage() {
  return (
    <main className="dp-dots flex min-h-screen items-center justify-center p-4">
      <Suspense>
        <ConsentView />
      </Suspense>
    </main>
  );
}
