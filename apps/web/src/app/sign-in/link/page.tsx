import type { Metadata } from 'next';

import { LinkConfirm } from '../../../features/auth/LinkConfirm.tsx';

export const metadata: Metadata = { title: 'Sign in', referrer: 'no-referrer' };

/** LR-74: an emailed sign-in link opens here; the token is in the fragment. */
export default function SignInLinkPage() {
  return (
    <main className="dp-dots flex min-h-screen items-center justify-center p-4">
      <LinkConfirm />
    </main>
  );
}
