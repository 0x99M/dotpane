import type { ReactNode } from 'react';

export interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  /** Usually one primary Button. */
  action?: ReactNode;
}

export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-card bg-surface px-6 py-14 text-center shadow-card">
      <h2 className="text-xl font-bold">{title}</h2>
      {description !== undefined && (
        <p className="max-w-md text-[15px] text-muted">{description}</p>
      )}
      {action !== undefined && <div className="mt-3">{action}</div>}
    </div>
  );
}
