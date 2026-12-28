import type { Metadata } from 'next';

import { KeysView } from '../../../features/secrets/KeysView.tsx';

export const metadata: Metadata = { title: 'Keys' };

/** `?create=NAME` (a pane's "Add a key" for a slot) opens the Add dialog for that name. */
export default async function KeysPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { create } = await searchParams;
  return <KeysView createName={typeof create === 'string' ? create : undefined} />;
}
