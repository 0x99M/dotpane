// TEST-PLAN §3.31 (DK): the command that makes an operator's secret prints none of it (SEC-36).
import { base32Decode } from '@dotpane/crypto';
import { describe, expect, it } from 'vitest';

import { parseOperators } from '../config/env.ts';
import { runOperatorCli } from './operator-cli.ts';

function run(argv: string[], write = true) {
  const out: string[] = [];
  const err: string[] = [];
  const files = new Map<string, string>();
  const code = runOperatorCli(argv, {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    writeSecret: (file, text) => {
      if (!write) throw new Error('exists');
      files.set(file, text);
    },
  });
  return { code, out, err, files };
}

describe('operator new (SEC-36)', () => {
  it('TC-DK-012 writes the secret, the line for the app and the pair for OPERATORS to a file, and prints none of them', () => {
    const made = run(['new', ' You@Example.com ', '/tmp/op.txt']);
    expect(made.code).toBe(0);
    const text = made.files.get('/tmp/op.txt') ?? '';
    const pair = /^you@example\.com:([A-Z2-7]{32})$/m.exec(text);
    const secret = pair?.[1] ?? '';
    expect(base32Decode(secret)).toHaveLength(20);
    expect(text).toContain(`otpauth://totp/Dotpane%20desk:you%40example.com?secret=${secret}&`);
    // What it wrote is what the api's setting takes.
    expect([...(parseOperators(pair?.[0])?.keys() ?? [])]).toEqual(['you@example.com']);
    // Nothing of it reaches the terminal.
    expect(made.out.join('\n')).toBe(
      'wrote /tmp/op.txt: open it yourself; nothing in it was printed here',
    );
    expect(`${made.out.join('')}${made.err.join('')}`).not.toContain(secret);

    // Used wrongly, or onto a file that is there: nothing is made.
    for (const argv of [[], ['new'], ['new', 'you@example.com'], ['new', 'nobody', 'f'], ['list']])
      expect([run(argv).code, run(argv).files.size], argv.join(' ')).toEqual([2, 0]);
    const there = run(['new', 'you@example.com', '/tmp/op.txt'], false);
    expect([there.code, there.out]).toEqual([1, []]);
    expect(there.err.join('')).not.toMatch(/[A-Z2-7]{32}/);
  });
});
