'use client';
import { QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';

import { createQueryClient } from '../lib/query.ts';
import { leaveForSignIn } from '../lib/session.ts';
import { ToastProvider } from './ui/Toast.tsx';

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => createQueryClient(leaveForSignIn));
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>
  );
}
