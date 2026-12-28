// The frame's end of the MessageChannel (TDD §6.4). Requests carry an id; replies settle the
// matching promise. The client applies the host's limits itself (FRAME.frameToHostMaxBytes,
// messagesPerSecond, logsPerSecond; OQ-18, OQ-19), so a well-behaved pane gets an immediate
// DashError instead of a message the host drops.
//
// The host rejects RPCs that arrive before the frame said `ready` (TC-RT-007). The pane's module
// runs before `ready` is sent, and panes commonly fetch or log at module scope (the Fetch JSON
// template calls dash.refresh at the top), so the runtime's client holds RPCs until `ready()`
// and then sends them, in order, right after it.
import { FRAME } from '@dotpane/shared/constants';
import type { FrameToHost, HostToFrame } from '@dotpane/shared';

import { utf8Length } from './bytes.ts';
import { dashError } from './errors.ts';
import { encode, type ParamsOf, type RpcMethod } from './protocol.ts';

interface Pending {
  resolve(value: unknown): void;
  reject(error: DashError): void;
}

type Result = Extract<HostToFrame, { type: 'result' }>;

export interface PortLike {
  postMessage(message: unknown): void;
}

/** A fixed one-second window counter. */
class PerSecond {
  readonly #max: number;
  #start = -Infinity;
  #count = 0;
  constructor(max: number) {
    this.#max = max;
  }
  take(now: number): boolean {
    if (now - this.#start >= 1000) {
      this.#start = now;
      this.#count = 0;
    }
    if (this.#count >= this.#max) return false;
    this.#count++;
    return true;
  }
}

export interface RpcClientOptions {
  /** Hold RPCs until `ready()` (the runtime); otherwise send at once. */
  holdUntilReady?: boolean;
}

export class RpcClient {
  readonly #port: PortLike;
  #ready: boolean;
  readonly #held: FrameToHost[] = [];
  readonly #pending = new Map<number, Pending>();
  readonly #messages = new PerSecond(FRAME.messagesPerSecond);
  readonly #logs = new PerSecond(FRAME.logsPerSecond);
  #nextId = 1;

  constructor(port: PortLike, options: RpcClientOptions = {}) {
    this.#port = port;
    this.#ready = options.holdUntilReady !== true;
  }

  /** Sends `ready`, then every RPC held until now, in order. Only the first call counts. */
  ready(): void {
    if (this.#ready) return;
    this.#ready = true;
    this.#port.postMessage(encode.ready());
    for (const message of this.#held.splice(0)) this.#port.postMessage(message);
  }

  /** RPCs wait for `ready`; nothing else does (the host accepts `error` before it). */
  #post(message: FrameToHost): void {
    if (this.#ready) this.#port.postMessage(message);
    else this.#held.push(message);
  }

  /** Sends an RPC and resolves with its result, or rejects with a DashError. */
  call<M extends RpcMethod>(method: M, params: ParamsOf<M>): Promise<unknown> {
    const id = this.#nextId++;
    const message = encode.rpc(id, method, params);
    const problem = this.#check(message, method);
    if (problem !== undefined) return Promise.reject(problem);
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#post(message);
    });
  }

  /** Fire-and-forget (`log`): over-limit or oversized messages are dropped silently. */
  notify<M extends RpcMethod>(method: M, params: ParamsOf<M>): void {
    const message = encode.rpc(this.#nextId++, method, params);
    if (method === 'log' && !this.#logs.take(Date.now())) return;
    if (this.#check(message, method) === undefined) this.#post(message);
  }

  /** `error` (and `ready` for clients that don't hold): dropped silently when over the rate. */
  send(message: FrameToHost): void {
    if (this.#messages.take(Date.now())) this.#port.postMessage(message);
  }

  /** Settles the request a `result` message answers. Unknown ids are ignored. */
  settle(result: Result): void {
    const pending = this.#pending.get(result.id);
    if (pending === undefined) return;
    this.#pending.delete(result.id);
    if (result.ok) pending.resolve(result.result);
    else pending.reject(dashError(result.error.code, result.error.message));
  }

  #check(message: FrameToHost, method: RpcMethod): DashError | undefined {
    const bytes = utf8Length(JSON.stringify(message));
    if (bytes > FRAME.frameToHostMaxBytes)
      return method === 'fetch'
        ? dashError('PROXY_REQUEST_TOO_LARGE', 'the request is too large to send')
        : dashError('VALIDATION_FAILED', 'the message is too large to send');
    if (!this.#messages.take(Date.now()))
      return dashError('RATE_LIMITED', 'too many messages from this pane');
    return undefined;
  }
}
