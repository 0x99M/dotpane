import type { Metadata } from 'next';

import { PlanSection } from '../../../../features/account/PlanSection.tsx';
import { SettingsShell } from '../../../../features/account/SettingsShell.tsx';

export const metadata: Metadata = { title: 'Plan and billing' };

/** Settings → Plan and billing (FR-12; OQ-116, screen 17). */
export default function PlanPage() {
  return (
    <SettingsShell section="plan">
      <PlanSection />
    </SettingsShell>
  );
}
