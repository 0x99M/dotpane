import { describe, expect, it } from 'vitest';

import { focusableBlocks } from './focusable-blocks.ts';

describe('focusableBlocks', () => {
  it('makes every pre focusable once and leaves other tags alone', () => {
    expect(
      focusableBlocks(
        '<p>a</p><pre>x</pre><pre class="c">y</pre><pre tabindex="-1">z</pre><prefix>',
      ),
    ).toBe(
      '<p>a</p><pre tabindex="0">x</pre><pre tabindex="0" class="c">y</pre><pre tabindex="-1">z</pre><prefix>',
    );
  });

  it('makes every table focusable once, not its parts', () => {
    expect(
      focusableBlocks('<table><thead><tr><th>a</th></tr></thead></table><table tabindex="0">'),
    ).toBe('<table tabindex="0"><thead><tr><th>a</th></tr></thead></table><table tabindex="0">');
  });
});
