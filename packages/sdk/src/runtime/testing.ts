// Test helpers: a dash wired to a recording port (unit tests only).
import type { FrameToHost } from '@dotpane/shared';

import { createDash, type DashState } from './dash.ts';
import { RpcClient } from './rpc.ts';

export type Sent = Extract<FrameToHost, { type: 'rpc' }>;

export function dashHarness(state: Partial<DashState> = {}) {
  const sent: FrameToHost[] = [];
  const rpc = new RpcClient({ postMessage: (m) => sent.push(m as FrameToHost) });
  const reported: unknown[] = [];
  const warned: unknown[] = [];
  const controller = createDash(
    {
      props: { a: 1 },
      theme: { '--dash-bg': '#fff' },
      size: { cols: 4, rows: 3, width: 300, height: 200 },
      visible: true,
      minRefreshSeconds: 15,
      ...state,
    },
    rpc,
    { report: (e) => reported.push(e), warn: (e) => warned.push(e) },
  );
  const rpcs = () => sent.filter((m): m is Sent => m.type === 'rpc');
  const last = (): Sent => {
    const m = rpcs().at(-1);
    if (m === undefined) throw new Error('nothing sent');
    return m;
  };
  /** Answers the last RPC. */
  const ok = (result?: unknown) => {
    rpc.settle({ type: 'result', id: last().id, ok: true, result: result as never });
  };
  const fail = (code: DashErrorCode, message = 'nope') => {
    rpc.settle({ type: 'result', id: last().id, ok: false, error: { code, message } });
  };
  return { ...controller, rpc, sent, rpcs, last, ok, fail, reported, warned };
}

/** Lets pending microtasks (async dash methods) post their message. */
export const tick = () => new Promise((r) => setTimeout(r, 0));
