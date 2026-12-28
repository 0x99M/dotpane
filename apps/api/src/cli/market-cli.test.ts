// LR-54: the operator's report list prints sellers' and reporters' text with no control codes.
import { describe, expect, it } from 'vitest';

import { inspectable, printable } from './market-cli.ts';

describe('market reports (LR-54)', () => {
  it('TC-MK-028 control characters, line breaks and direction marks become one space', () => {
    expect(printable('Weather\u001b[2K\u001b[1A2026-01-01\tforged')).toBe(
      'Weather [2K [1A2026-01-01 forged',
    );
    expect(printable('a\r\nb c‮d\u0085e')).toBe('a b c d e');
    expect(printable('  plain   text ')).toBe('plain text');
  });
});

describe('market show (LR-51)', () => {
  it('TC-MK-031 a seller’s code prints as JSON with every control and invisible character escaped', () => {
    const code = {
      js: 'const x = 1;\u001b[2K\u007f\u0085‮\u2028// end',
      html: '<p>ok</p>',
    };
    const text = inspectable(code);
    // Nothing raw reaches the terminal, and the JSON reads back to exactly the code.
    // eslint-disable-next-line no-control-regex -- looking for them is the point
    expect(text).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e]/u);
    expect(text).toContain('\\u202e');
    expect(JSON.parse(text)).toEqual(code);
  });
});
