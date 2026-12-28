// What the docs layout adds to a page's rendered Markdown (OQ-152), at build time, so all of it
// is in the HTML the server sends (SITE-01):
//   - every <h2> gets a link to itself, shown on hover and on focus;
//   - one code block is marked as the page's code card (`data-card`), which the layout keeps in
//     view beside the text on a wide screen. It is the same <pre>, in the same place in the HTML:
//     nothing is copied, so a screen reader meets the code once, and without CSS or JavaScript it
//     reads where the Markdown has it.
// The card is the first code block of the page's first section, or, when that section has none,
// a code block before the first heading. A page whose samples come later (a step in a guide)
// has no card: its code stays beside the step it belongs to.

const PRE = /<pre\b([^>]*)>/g;
const H2 = /<h2\b([^>]*)>([\s\S]*?)<\/h2>/g;

function attr(attrs: string, name: string): string | undefined {
  return new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1];
}

/** `language-js` on the <code> inside a <pre>, as the Markdown renderer writes it. */
function languageAt(html: string, from: number): string {
  const code = /^\s*<code\b[^>]*\bclass="[^"]*\blanguage-([a-z0-9-]+)/.exec(html.slice(from));
  return code?.[1] ?? '';
}

/** Where the page's card code block opens, or -1. */
export function cardAt(html: string): number {
  const headings = [...html.matchAll(/<h2\b/g)].map((m) => m.index);
  const first = headings[0];
  const second = headings[1] ?? html.length;
  const blocks = [...html.matchAll(PRE)].map((m) => m.index);
  if (first === undefined) return blocks[0] ?? -1;
  const inFirstSection = blocks.find((at) => at > first && at < second);
  if (inFirstSection !== undefined) return inFirstSection;
  const beforeIt = blocks.find((at) => at < first);
  return beforeIt ?? -1;
}

function plain(html: string): string {
  return html.replace(/<[^>]+>/g, '').trim();
}

export function docsHtml(html: string): { html: string; card: boolean } {
  const at = cardAt(html);
  let out = html;
  if (at !== -1 && !/^<pre\b[^>]*\bdata-card\b/.test(html.slice(at))) {
    const open = /^<pre\b([^>]*)>/.exec(html.slice(at));
    const tag = open?.[0] ?? '<pre>';
    const lang = languageAt(html, at + tag.length);
    const marked = `<pre data-card${lang === '' ? '' : ` data-lang="${lang}"`}${open?.[1] ?? ''}>`;
    out = html.slice(0, at) + marked + html.slice(at + tag.length);
  }
  out = out.replace(H2, (whole, attrs: string, inner: string) => {
    const id = attr(attrs, 'id');
    if (id === undefined || inner.includes('class="hash"')) return whole;
    return `<h2${attrs}>${inner}<a class="hash" href="#${id}" aria-label="Link to ${plain(inner).replace(/"/g, '&quot;')}">#</a></h2>`;
  });
  return { html: out, card: at !== -1 };
}
