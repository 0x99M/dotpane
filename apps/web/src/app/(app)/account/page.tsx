import type { Metadata } from 'next';

import { AccountView } from '../../../features/account/AccountView.tsx';

export const metadata: Metadata = { title: 'Settings' };

export default function AccountPage() {
  return <AccountView />;
}
