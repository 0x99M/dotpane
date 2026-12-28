import { Button } from './Button.tsx';

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
}

/** A failed load: what happened, and a way to try again. */
export function ErrorState({ title = "Couldn't load this", message, onRetry }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-2 rounded-card bg-danger-soft p-5 ring-1 ring-danger ring-inset"
    >
      <h2 className="text-[15px] font-bold text-danger">{title}</h2>
      <p className="text-sm">{message}</p>
      {onRetry !== undefined && (
        <Button size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
