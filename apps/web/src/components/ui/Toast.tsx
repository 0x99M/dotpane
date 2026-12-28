'use client';
// Toasts on Radix. `useToast()` returns a function that shows one; errors are announced
// assertively (type "foreground"), the rest politely.
import { Toast as T } from 'radix-ui';
import { createContext, type ReactNode, use, useCallback, useRef, useState } from 'react';

import { cx } from './cx.ts';
import { Icon } from './Icon.tsx';

export type ToastTone = 'info' | 'success' | 'danger';

export interface ToastInput {
  title: string;
  description?: string;
  tone?: ToastTone;
  action?: { label: string; onClick: () => void };
}

interface ToastItem extends ToastInput {
  id: number;
}

/** The tone's dot on the dark card; the title carries the meaning, the dot only repeats it. */
const DOTS: Record<ToastTone, string> = {
  info: 'bg-on-dark-muted',
  success: 'bg-accent',
  danger: 'bg-danger-on-dark',
};

const ToastContext = createContext<((toast: ToastInput) => void) | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(0);
  const show = useCallback((toast: ToastInput) => {
    nextId.current += 1;
    const id = nextId.current;
    setItems((xs) => [...xs, { ...toast, id }]);
  }, []);
  const dismiss = (id: number) => {
    setItems((xs) => xs.filter((x) => x.id !== id));
  };
  return (
    <ToastContext value={show}>
      <T.Provider swipeDirection="right" duration={6000} label="Notification">
        {children}
        {items.map((item) => (
          <T.Root
            key={item.id}
            type={item.tone === 'danger' ? 'foreground' : 'background'}
            onOpenChange={(open) => {
              if (!open) dismiss(item.id);
            }}
            className="flex items-start gap-3 rounded-pane bg-text py-3.5 pr-2 pl-4.5 text-on-dark shadow-overlay"
          >
            <span
              aria-hidden="true"
              className={cx('mt-1.5 h-2.5 w-2.5 shrink-0 rounded-pill', DOTS[item.tone ?? 'info'])}
            />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <T.Title className="text-sm font-bold">{item.title}</T.Title>
              {item.description !== undefined && (
                <T.Description className="text-[13px] text-on-dark-muted">
                  {item.description}
                </T.Description>
              )}
              {item.action !== undefined && (
                <T.Action
                  altText={item.action.label}
                  onClick={item.action.onClick}
                  className="-mb-2 min-h-9 self-start text-[13px] font-bold text-accent hover:underline"
                >
                  {item.action.label}
                </T.Action>
              )}
            </div>
            <T.Close asChild>
              <button
                type="button"
                aria-label="Dismiss"
                title="Dismiss"
                className="-my-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-pill text-on-dark-muted hover:text-on-dark"
              >
                <Icon name="close" />
              </button>
            </T.Close>
          </T.Root>
        ))}
        <T.Viewport className="fixed right-4 bottom-4 z-50 flex w-[min(24rem,calc(100vw-32px))] flex-col gap-2 outline-none" />
      </T.Provider>
    </ToastContext>
  );
}

export function useToast(): (toast: ToastInput) => void {
  const show = use(ToastContext);
  if (show === null) throw new Error('useToast() needs a <ToastProvider>');
  return show;
}
