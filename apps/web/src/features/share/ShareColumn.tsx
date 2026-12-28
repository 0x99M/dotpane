// The People and Link tabs of the Share dialog (OQ-124): one column in the middle of the dialog,
// which scrolls on its own, and under it the tab's actions in a bar that stays in view.
import type { ReactNode } from 'react';

import { FlushBar } from '../../components/ui/Dialog.tsx';

export function ShareColumn({ children, bar }: { children: ReactNode; bar?: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[600px] flex-col gap-5 px-4 py-6 md:py-7">
          {children}
        </div>
      </div>
      {bar !== undefined && <FlushBar>{bar}</FlushBar>}
    </div>
  );
}
