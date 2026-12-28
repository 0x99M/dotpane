// Validation of everything a frame sends (SEC-09, TDD §6.4): size first (FRAME.frameToHostMaxBytes),
// then the strict `FrameToHostSchema`, then the per-method payload caps. Frames are hostile: any
// value may arrive here, including ones JSON can't represent.
import {
  type ErrorCode,
  FRAME,
  type FrameToHost,
  FrameToHostSchema,
  utf8ByteLength,
} from '@dotpane/shared';

export type RejectReason = 'flood' | 'too_large' | 'invalid' | 'not_ready' | 'log_flood';

export type CheckResult =
  | { ok: true; message: FrameToHost }
  | { ok: false; reason: RejectReason; code: ErrorCode; id: number | undefined };

/** The RPC id of a message, if it has a usable one (so an error can be sent back). */
export function messageId(data: unknown): number | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const id = (data as { id?: unknown }).id;
  return Number.isSafeInteger(id) && (id as number) >= 0 ? (id as number) : undefined;
}

function stringify(value: unknown): string | undefined {
  try {
    // undefined for undefined and functions, whatever the declared return type says.
    const text = JSON.stringify(value) as string | undefined;
    return text;
  } catch {
    return undefined; // cycles, BigInt, too deep
  }
}

/** LR-56: deeper than this is refused before any work (the validator would overflow). */
export const MAX_MESSAGE_DEPTH = 64;

/**
 * LR-56: a lower bound of the JSON length of `value`, counted as it walks and stopped as soon as
 * it passes `cap`: lengths of arrays and strings first, so `new Array(2 ** 32 - 1)` (nothing to
 * send, half a gigabyte to stringify) costs nothing. Undefined for what JSON can't hold within
 * MAX_MESSAGE_DEPTH (too deep, a cycle, a BigInt, a symbol).
 */
export function jsonLowerBound(value: unknown, cap: number): number | undefined {
  let total = 0;
  const stack: [unknown, number][] = [[value, 0]];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const [v, depth] = item;
    if (depth > MAX_MESSAGE_DEPTH) return undefined;
    if (v === undefined)
      total += 0; // dropped from an object (null in an array: still a bound)
    else if (v === null || typeof v === 'boolean') total += 4;
    else if (typeof v === 'number') total += 1;
    else if (typeof v === 'string') total += v.length + 2;
    else if (typeof v === 'bigint' || typeof v === 'symbol') return undefined;
    else if (typeof v === 'function') total += 0;
    else if (Array.isArray(v)) {
      total += 2 + Math.max(0, v.length - 1);
      if (total > cap) return total;
      for (let i = 0; i < v.length && total <= cap; i++) stack.push([v[i] as unknown, depth + 1]);
    } else {
      const keys = Object.keys(v);
      // Braces, each key's quotes and colon, and the commas between: never more than JSON has.
      total += 2 + keys.length * 3 + Math.max(0, keys.length - 1);
      if (total > cap) return total;
      for (const k of keys) {
        total += k.length;
        if (total > cap) return total;
        stack.push([(v as Record<string, unknown>)[k], depth + 1]);
      }
    }
    if (total > cap) return total;
  }
  return total;
}

/**
 * UTF-8 bytes of the JSON form of `value`, or undefined if it has none (cycles, BigInt, too deep).
 * Skips encoding when a bounded walk (LR-56) or the string length alone decides against `cap`.
 */
export function jsonSize(value: unknown, cap = Infinity): number | undefined {
  if (Number.isFinite(cap)) {
    const bound = jsonLowerBound(value, cap);
    if (bound === undefined) return undefined;
    if (bound > cap) return bound;
  }
  const text = stringify(value);
  if (text === undefined) return undefined;
  if (text.length > cap) return text.length; // every UTF-16 unit is at least one byte
  return utf8ByteLength(text);
}

export function checkFrameMessage(data: unknown): CheckResult {
  const id = messageId(data);
  const size = jsonSize(data, FRAME.frameToHostMaxBytes);
  if (size === undefined) return { ok: false, reason: 'invalid', code: 'VALIDATION_FAILED', id };
  if (size > FRAME.frameToHostMaxBytes) {
    const isFetch = (data as { method?: unknown }).method === 'fetch';
    return {
      ok: false,
      reason: 'too_large',
      code: isFetch ? 'PROXY_REQUEST_TOO_LARGE' : 'VALIDATION_FAILED',
      id,
    };
  }
  // LR-56: whatever the validator itself throws is a refusal, never an error out of the handler.
  let parsed;
  try {
    parsed = FrameToHostSchema.safeParse(data);
  } catch {
    return { ok: false, reason: 'invalid', code: 'VALIDATION_FAILED', id };
  }
  if (!parsed.success) return { ok: false, reason: 'invalid', code: 'VALIDATION_FAILED', id };
  const message = parsed.data;
  const over = (value: unknown, cap: number) => (jsonSize(value, cap) ?? Infinity) > cap;
  if (
    message.type === 'rpc' &&
    ((message.method === 'log' && over(message.params, FRAME.logMaxBytes)) ||
      (message.method === 'emit' &&
        over(message.params.payload ?? null, FRAME.emitPayloadMaxBytes)))
  )
    return { ok: false, reason: 'too_large', code: 'VALIDATION_FAILED', id };
  return { ok: true, message };
}
