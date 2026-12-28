import type { PipeTransform } from '@nestjs/common';
import type * as z from 'zod';

import { AppError } from './problem.ts';

/** Deeper JSON than this is refused before zod or Postgres recurse into it. */
export const MAX_JSON_DEPTH = 64;

/**
 * Problems no schema should have to repeat, checked iteratively (no recursion, so hostile input
 * can't exhaust the stack): nesting deeper than MAX_JSON_DEPTH, and U+0000, which Postgres
 * `text` and `jsonb` cannot store (it would surface as a 500).
 */
export function jsonInputProblem(value: unknown): string | null {
  const stack: [unknown, number][] = [[value, 0]];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const [v, depth] = next;
    if (typeof v === 'string') {
      if (v.includes('\u0000')) return 'Text must not contain NUL characters.';
    } else if (v !== null && typeof v === 'object') {
      if (depth >= MAX_JSON_DEPTH)
        return `JSON must not be nested deeper than ${String(MAX_JSON_DEPTH)} levels.`;
      for (const [k, child] of Object.entries(v)) {
        if (k.includes('\u0000')) return 'Text must not contain NUL characters.';
        stack.push([child, depth + 1]);
      }
    }
  }
  return null;
}

/**
 * A zod issue as a field error that repeats nothing from the input (SEC-03, TC-OBS-004). Zod's
 * messages describe the expectation, except two that name a key the client sent: an unknown
 * key (in the message) and a rejected record key (at the end of the path).
 */
function fieldError(issue: z.core.$ZodIssue): { path: string; message: string } {
  if (issue.code === 'unrecognized_keys')
    return { path: issue.path.join('.'), message: 'Unrecognized key.' };
  if (issue.code === 'invalid_key')
    return { path: issue.path.slice(0, -1).join('.'), message: 'Invalid key.' };
  return { path: issue.path.join('.'), message: issue.message };
}

/** Validates a body/query with a shared zod schema (TDD §1 principle 6). */
export class ZodPipe<T extends z.ZodType> implements PipeTransform<unknown, z.infer<T>> {
  readonly #schema: T;
  constructor(schema: T) {
    this.#schema = schema;
  }

  transform(value: unknown): z.infer<T> {
    const problem = jsonInputProblem(value);
    if (problem !== null) throw new AppError(400, 'VALIDATION_FAILED', problem);
    const result = this.#schema.safeParse(value);
    if (result.success) return result.data;
    throw new AppError(400, 'VALIDATION_FAILED', 'The request body is invalid.', {
      errors: result.error.issues.map(fieldError),
    });
  }
}
