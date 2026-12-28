// TC-SITE-039 (OQ-152): what the docs layout adds to a page's rendered Markdown.
import { describe, expect, it } from 'vitest';

import { cardAt, docsHtml } from './docs-html.ts';

const pre = (lang: string, code: string) =>
  `<pre tabindex="0"><code class="language-${lang}">${code}</code></pre>`;
const h2 = (id: string, text: string) => `<h2 id="${id}">${text}</h2>`;

describe('the docs page’s code card (OQ-152)', () => {
  it('TC-SITE-039 is the first code block of the first section', () => {
    const html = `<p>Lead.</p>${pre('ts', 'sig()')}${h2('example', 'Example')}<p>Text.</p>${pre('js', 'run()')}${h2('options', 'Options')}${pre('js', 'later()')}`;
    const out = docsHtml(html);
    expect(out.card).toBe(true);
    // The same element, in the same place: marked, not moved or copied.
    expect(out.html.match(/<pre\b/g)).toHaveLength(3);
    expect(out.html.match(/data-card/g)).toHaveLength(1);
    expect(out.html).toContain(
      '<pre data-card data-lang="js" tabindex="0"><code class="language-js">run()</code></pre>',
    );
    expect(out.html.indexOf('data-card')).toBeGreaterThan(out.html.indexOf('id="example"'));
    expect(out.html.indexOf('data-card')).toBeLessThan(out.html.indexOf('id="options"'));
    // Every word of the page is still there, once.
    const text = (s: string) =>
      s.replace(/<a class="hash"[^>]*>#<\/a>/g, '').replace(/<[^>]+>/g, '');
    expect(text(out.html)).toBe(text(html));
  });

  it('TC-SITE-039 else a code block before the first heading; a sample in a later step is left where it is', () => {
    const lead = `<p>Lead.</p>${pre('js', 'first()')}${h2('a', 'A')}<table></table>${h2('b', 'B')}${pre('js', 'x()')}`;
    expect(docsHtml(lead).html).toContain(
      '<pre data-card data-lang="js" tabindex="0"><code class="language-js">first()',
    );
    const guide = `<p>Lead.</p>${h2('a', '1. Sign in')}<p>x</p>${h2('b', '2. Make')}${pre('html', '&lt;p&gt;')}`;
    expect(docsHtml(guide)).toEqual({
      html: expect.not.stringContaining('data-card') as string,
      card: false,
    });
    expect(cardAt('<p>No code at all.</p>')).toBe(-1);
    // A page with no headings: its first block.
    expect(docsHtml(`<p>x</p>${pre('json', '{}')}`).html).toContain('data-card data-lang="json"');
    // A block with no language is still a card, without a label.
    expect(docsHtml(`${h2('a', 'A')}<pre><code>plain</code></pre>`).html).toContain(
      '<pre data-card><code>plain</code></pre>',
    );
  });

  it('TC-SITE-039 every section heading links to itself, by its own id, once', () => {
    const out = docsHtml(
      `${h2('the-response', 'The response')}<p>x</p><h2>No id</h2><h3 id="deep">Deep</h3>`,
    );
    expect(out.html).toContain(
      '<h2 id="the-response">The response<a class="hash" href="#the-response" aria-label="Link to The response">#</a></h2>',
    );
    // A heading with no id has nowhere to link; smaller headings are left alone.
    expect(out.html).toContain('<h2>No id</h2>');
    expect(out.html).toContain('<h3 id="deep">Deep</h3>');
    // Markup inside a heading is kept; the label is its words only.
    const coded = docsHtml('<h2 id="x"><code>dash.on</code> and "more"</h2>').html;
    expect(coded).toContain('aria-label="Link to dash.on and &quot;more&quot;"');
    // Run twice, nothing is added twice.
    expect(docsHtml(out.html).html).toBe(out.html);
  });
});
