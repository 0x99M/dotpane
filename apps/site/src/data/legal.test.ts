// SITE.md §4: the policies are copied from the design, not rewritten. This test reads the
// design file's content() and requires the site's data to equal it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { LEGAL, LEGAL_NAV } from './legal.ts';

interface DesignSection {
  h: string;
  paras: string[];
  items: string[];
}
type DesignDocs = Record<string, { title: string; lead: string; sections: DesignSection[] }>;

function designContent(): DesignDocs {
  const html = readFileSync(
    new URL('../../../../docs/design/site/SiteLegal.dc.html', import.meta.url),
    'utf8',
  );
  const script = html.slice(html.indexOf('class Component'), html.lastIndexOf('</script>'));
  // The design's own script, run with a stand-in base class. It only builds plain objects.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const make = new Function('DCLogic', `${script}\nreturn Component;`) as (
    base: unknown,
  ) => new () => {
    content(): DesignDocs;
  };
  const Component = make(Object);
  return new Component().content();
}

describe('legal text', () => {
  it('equals the text in SiteLegal.dc.html, word for word', () => {
    const design = designContent();
    expect(Object.keys(LEGAL).sort()).toEqual(Object.keys(design).sort());
    for (const [key, doc] of Object.entries(design)) {
      expect(LEGAL[key as keyof typeof LEGAL]).toEqual({
        title: doc.title,
        lead: doc.lead,
        sections: doc.sections.map((s) => ({ heading: s.h, paras: s.paras, items: s.items })),
      });
    }
  });

  it('links every policy once, at its SITE.md address', () => {
    expect(LEGAL_NAV.map((n) => [n.key, n.href])).toEqual([
      ['terms', '/terms'],
      ['privacy', '/privacy'],
      ['refund', '/refund'],
      ['aup', '/acceptable-use'],
    ]);
  });

  it('names the operator and Paddle as merchant of record (SITE.md §4)', () => {
    const all = JSON.stringify(LEGAL);
    expect(all).toContain('operated by 0x99M');
    expect(all).toContain(
      'Payment processing is handled by Paddle as our Merchant of Record. You agree to Paddle’s terms when completing a purchase.',
    );
  });
});
