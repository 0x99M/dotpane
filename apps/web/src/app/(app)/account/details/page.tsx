import type { Metadata } from 'next';

import { AccountSection } from '../../../../features/account/AccountView.tsx';
import { SettingsShell } from '../../../../features/account/SettingsShell.tsx';

export const metadata: Metadata = { title: 'Account' };

/** Settings → Account (OQ-116, screen 17). */
export default function AccountDetailsPage() {
  return (
    <SettingsShell section="account">
      <AccountSection />
    </SettingsShell>
  );
}
