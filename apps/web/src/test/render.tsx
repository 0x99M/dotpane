// Component-test helpers (happy-dom). Every test file that renders calls `setupDom()` once.
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, type RenderResult, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, vi } from 'vitest';

import { ToastProvider } from '../components/ui/Toast.tsx';
import { createQueryClient } from '../lib/query.ts';

export function setupDom(): void {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
}

/**
 * Chooses an option of a dropdown (components/ui/Select.tsx) as someone would: open it, then
 * click the option, found by its value. The list is drawn outside the dropdown, at the end of
 * the page, so it is looked for in the whole document.
 */
export async function choose(dropdown: HTMLElement, value: string): Promise<void> {
  await userEvent.click(dropdown);
  const option = await waitFor(() => {
    const found = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (o) => o.dataset['value'] === value,
    );
    if (found === undefined) throw new Error(`no option with the value "${value}"`);
    return found;
  });
  await userEvent.click(option);
}

/** The value a dropdown holds (its words are its text). */
export const chosenIn = (dropdown: HTMLElement): string | undefined => dropdown.dataset['value'];

/** The options a dropdown offers, in order, as their words: opened, read, and closed again. */
export async function optionsOf(dropdown: HTMLElement): Promise<string[]> {
  await userEvent.click(dropdown);
  const list = await waitFor(() => {
    const found = document.querySelector('[role="listbox"]');
    if (found === null) throw new Error('the dropdown did not open');
    return found;
  });
  const words = [...list.querySelectorAll('[role="option"]')].map((o) => o.textContent);
  await userEvent.keyboard('{Escape}');
  await waitFor(() => {
    if (document.querySelector('[role="listbox"]') !== null)
      throw new Error('the dropdown did not close');
  });
  return words;
}

export interface Rendered extends RenderResult {
  onUnauthenticated: ReturnType<typeof vi.fn>;
}

/** Renders inside the app's providers (a fresh QueryClient, no retries) . */
export function renderApp(ui: ReactElement): Rendered {
  const onUnauthenticated = vi.fn();
  const client = createQueryClient(onUnauthenticated);
  client.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  const result = render(
    <QueryClientProvider client={client}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
  return Object.assign(result, { onUnauthenticated });
}

export interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

type Reply =
  { status: number; body?: unknown } | ((call: Call) => { status: number; body?: unknown });

/**
 * Stubs global fetch with a route table: `'GET /api/v1/me': {status: 200, body}`. Unknown
 * routes answer 404 NOT_FOUND. Returns the recorded calls.
 */
export function stubApi(routes: Record<string, Reply>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const call: Call = {
      method,
      url,
      headers: { ...(init.headers as Record<string, string>) },
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const route = routes[`${method} ${url}`];
    const reply = typeof route === 'function' ? route(call) : route;
    const { status, body } = reply ?? { status: 404, body: problem(404, 'NOT_FOUND') };
    return Promise.resolve(
      new Response(status === 204 || body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  });
  return calls;
}

/** The last element; fails the test when there is none. */
export function last<T>(items: readonly T[]): T {
  const item = items[items.length - 1];
  if (item === undefined) throw new Error('expected at least one element');
  return item;
}

export function problem(status: number, code: string, detail?: string) {
  return {
    type: 'about:blank',
    title: code,
    status,
    code,
    requestId: 'req-test',
    ...(detail === undefined ? {} : { detail }),
  };
}

export const ids = {
  user: '01930000-0000-7000-8000-000000000001',
  canvasA: '01930000-0000-7000-8000-00000000000a',
  canvasB: '01930000-0000-7000-8000-00000000000b',
  canvasC: '01930000-0000-7000-8000-00000000000c',
};

export function meBody(
  overrides: {
    githubLinked?: boolean;
    lastCanvasId?: string | null;
    plan?: 'free' | 'pro' | 'max' | 'ultra';
  } = {},
) {
  return {
    user: {
      id: ids.user,
      email: 'ada@example.com',
      name: null,
      avatarUrl: null,
      githubLinked: overrides.githubLinked ?? false,
    },
    lastCanvasId: overrides.lastCanvasId ?? null,
    plan: overrides.plan ?? 'pro',
    limits: {
      minRefreshSeconds: 15,
      proxyMonthly: 100_000,
      proxyPerMinute: 60,
      canvasesPerUser: 20,
      panesPerUser: 100,
      secretsPerUser: 50,
    },
    usage: { month: '2026-11', proxyCalls: 42 },
  };
}

export function canvasBody(id: string, name: string, position: number, instanceCount = 0) {
  return {
    id,
    name,
    kind: 'dashboard' as const,
    columns: 12,
    cellHeight: 40,
    position,
    instanceCount,
    layoutVersion: 0,
  };
}
