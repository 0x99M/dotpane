import { redirect } from 'next/navigation';

/** The page is called Keys now (OQ-116); old links and bookmarks still arrive. */
export default async function SecretsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { create } = await searchParams;
  redirect(typeof create === 'string' ? `/keys?create=${encodeURIComponent(create)}` : '/keys');
}
