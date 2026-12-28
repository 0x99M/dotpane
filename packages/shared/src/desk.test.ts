// TEST-PLAN §3.31 (DK): what the desk shows of someone else's text can't hide anything (LR-54).
import { describe, expect, it } from 'vitest';

import { countHidden, DeskNoteRequestSchema, DeskUnlockRequestSchema, showHidden } from './desk.ts';

describe('the operator desk’s shapes (FR-24)', () => {
  it('TC-DK-007 writes hidden characters out where they are, and leaves ordinary text alone', () => {
    const plain = 'const a = "é";\n\tdraw(a);\r\n';
    expect(showHidden(plain)).toBe(plain);
    expect(countHidden(plain)).toBe(0);
    // A right-to-left override, a zero-width space, a NUL, an escape and a byte-order mark.
    const sly = 'let x\u202e = 1;\u200b\u0000\u001b[2J\ufeff';
    expect(showHidden(sly)).toBe('let x\\u202e = 1;\\u200b\\u0000\\u001b[2J\\ufeff');
    expect(countHidden(sly)).toBe(5);
    // Asked twice, the same answer (the pattern keeps no place between calls).
    expect(countHidden(sly)).toBe(5);
  });

  it('TC-DK-008 a code is six digits and a note is some words, at most 500 characters', () => {
    expect(DeskUnlockRequestSchema.safeParse({ code: '012345' }).success).toBe(true);
    for (const code of ['12345', '1234567', '12345a', ' 123456', 123456])
      expect(DeskUnlockRequestSchema.safeParse({ code }).success, String(code)).toBe(false);
    expect(DeskNoteRequestSchema.parse({ note: '  The link is dead.  ' }).note).toBe(
      'The link is dead.',
    );
    for (const note of ['', '   ', 'x'.repeat(501)])
      expect(DeskNoteRequestSchema.safeParse({ note }).success).toBe(false);
  });
});
