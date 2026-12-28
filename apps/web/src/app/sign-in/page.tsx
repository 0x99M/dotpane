import type { Metadata } from 'next';

import { SignInForm } from '../../features/auth/SignInForm.tsx';

export const metadata: Metadata = { title: 'Sign in' };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { error, next } = await searchParams;
  return (
    <main className="dp-dots flex min-h-screen items-center justify-center p-4">
      <SignInForm
        error={typeof error === 'string' ? error : undefined}
        next={typeof next === 'string' ? next : undefined}
      />
    </main>
  );
}
