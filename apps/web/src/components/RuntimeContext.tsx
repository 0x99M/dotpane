'use client';
// Where pane frames load the runtime from, decided on the server (USERCONTENT_ORIGIN is read at
// start; the build id is fixed at build time) and handed to client components.
import { createContext, type ReactNode, use } from 'react';

export interface RuntimeInfo {
  /** `{USERCONTENT_ORIGIN}/runtime/v1/{buildId}/frame.html`. */
  runtimeUrl: string;
}

const RuntimeContext = createContext<RuntimeInfo | null>(null);

export function RuntimeProvider({ value, children }: { value: RuntimeInfo; children: ReactNode }) {
  return <RuntimeContext value={value}>{children}</RuntimeContext>;
}

export function useRuntime(): RuntimeInfo {
  const info = use(RuntimeContext);
  if (info === null) throw new Error('useRuntime() needs a <RuntimeProvider>');
  return info;
}
