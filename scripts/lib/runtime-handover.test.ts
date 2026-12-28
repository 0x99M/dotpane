// OQ-106: the deploy keeps the runtime that production web names while it switches over.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  handoverProblem,
  KEPT_RULES_FILE,
  keptRuntimeId,
  namedRuntime,
  RUNTIME_HEADER_RULES,
  runtimeId,
} from './runtime-handover.ts';

const A = 'aaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbb';
const frame = (id: string) => `https://uc.example.com/runtime/v1/${id}/frame.html`;

describe('runtime handover (OQ-106)', () => {
  it('computes the same build id as @dotpane/sdk and reads the kept build', () => {
    // runtimeBuildId('<p>', 'x()', 1) from packages/sdk/src/assets.ts.
    const dir = mkdtempSync(join(tmpdir(), 'kept-'));
    expect(keptRuntimeId(dir)).toBeUndefined();
    writeFileSync(join(dir, 'frame.html'), '<p>');
    expect(keptRuntimeId(dir)).toBeUndefined();
    writeFileSync(join(dir, 'sdk.js'), 'x()');
    // Without a header-rules file, a build kept from before LR-55: the id of its files alone.
    expect(runtimeId('<p>', 'x()', 1)).toBe('3079b9ceddcaa0cf');
    expect(keptRuntimeId(dir)).toBe('3079b9ceddcaa0cf');
    // LR-55: the header rules are part of the id; a kept build says which it was served under.
    expect(runtimeId('<p>', 'x()')).toBe(runtimeId('<p>', 'x()', RUNTIME_HEADER_RULES));
    expect(runtimeId('<p>', 'x()', 2)).not.toBe('3079b9ceddcaa0cf');
    writeFileSync(join(dir, KEPT_RULES_FILE), '2\n');
    expect(keptRuntimeId(dir)).toBe(runtimeId('<p>', 'x()', 2));
  });

  it('finds the one runtime a page names, escaped as in the page’s data', () => {
    const page = `<script>self.__next_f.push([1,"{\\"runtimeUrl\\":\\"${frame(A)}\\"}"])</script>`;
    expect(namedRuntime(page)).toEqual({ url: new URL(frame(A)), id: A });
    expect(namedRuntime(`${page}${page}`)?.id).toBe(A);
    for (const bad of ['', 'no runtime', `${frame(A)} ${frame(B)}`, frame('A'.repeat(16))])
      expect(namedRuntime(bad), bad).toBeUndefined();
  });

  it('refuses a runtime change unless usercontent keeps what live web names', () => {
    expect(handoverProblem({ live: A, next: A, kept: undefined })).toBeUndefined();
    expect(handoverProblem({ live: A, next: B, kept: A })).toBeUndefined();
    expect(handoverProblem({ live: A, next: B, kept: undefined })).toContain(
      'pnpm runtime:keep-live',
    );
    expect(handoverProblem({ live: A, next: B, kept: B })).toContain('keeps bbbbbbbbbbbbbbbb');
    expect(handoverProblem({ live: undefined, next: B, kept: A })).toContain('--drop-old-runtime');
  });
});
