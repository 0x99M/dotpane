// The verify record `pnpm deploy:prod` reuses (RAILWAY-SETUP.md §8): it counts only for the same
// commit, the same Node and a recent pass.
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MAX_AGE_MS, readStamp, stampFile, writeStamp } from './verify-stamp.ts';

const COMMIT = 'a'.repeat(40);
const NODE = 'v24.14.1';
const AT = '2026-11-17T03:00:00.000Z';
const at = (ms: number) => new Date(Date.parse(AT) + ms);

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'verify-stamp-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('verify stamp', () => {
  it('reads back what verify wrote, readable only by the owner', () => {
    writeStamp(dir, { commit: COMMIT, node: NODE, at: AT });
    expect(readStamp(dir, COMMIT, NODE, at(60_000))).toEqual({
      commit: COMMIT,
      node: NODE,
      at: AT,
    });
    expect(statSync(stampFile(dir, COMMIT)).mode & 0o777).toBe(0o600);
  });

  it('counts only for the same commit and Node, within a day', () => {
    writeStamp(dir, { commit: COMMIT, node: NODE, at: AT });
    expect(readStamp(dir, 'b'.repeat(40), NODE, at(0))).toBeNull();
    expect(readStamp(dir, COMMIT, 'v24.15.0', at(0))).toBeNull();
    expect(readStamp(dir, COMMIT, NODE, at(MAX_AGE_MS))).not.toBeNull();
    expect(readStamp(dir, COMMIT, NODE, at(MAX_AGE_MS + 1))).toBeNull();
    expect(readStamp(dir, COMMIT, NODE, at(-1))).toBeNull();
  });

  it('LR-09 a gate has its own record next to verify’s', () => {
    writeStamp(dir, { commit: COMMIT, node: NODE, at: AT }, 'G6');
    expect(stampFile(dir, COMMIT, 'G6')).toMatch(/\.G6\.json$/u);
    expect(readStamp(dir, COMMIT, NODE, at(0), 'G6')).toEqual({
      commit: COMMIT,
      node: NODE,
      at: AT,
    });
    // Neither stands for the other.
    expect(readStamp(dir, COMMIT, NODE, at(0))).toBeNull();
    expect(readStamp(dir, COMMIT, NODE, at(0), 'G7')).toBeNull();
    expect(readStamp(dir, COMMIT, NODE, at(MAX_AGE_MS + 1), 'G6')).toBeNull();
  });

  it('ignores a missing, unreadable or mismatched record', () => {
    expect(readStamp(dir, COMMIT, NODE, at(0))).toBeNull();
    writeStamp(dir, { commit: COMMIT, node: NODE, at: AT });
    for (const body of [
      'not json',
      'null',
      JSON.stringify({ commit: 'x', node: NODE, at: AT }),
      JSON.stringify({ commit: COMMIT, node: NODE, at: 'x' }),
      JSON.stringify({ commit: COMMIT, node: NODE }),
    ]) {
      writeFileSync(stampFile(dir, COMMIT), body);
      expect(readStamp(dir, COMMIT, NODE, at(0))).toBeNull();
    }
  });

  it('only takes a full commit id, so the file name stays in its directory', () => {
    expect(() => stampFile(dir, '../../etc/passwd')).toThrow(/not a commit id/);
    expect(() => stampFile(dir, 'abc')).toThrow(/not a commit id/);
  });
});
