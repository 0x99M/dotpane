// The example panes (SITE-P14, SITE-P15): the page data is complete and consistent, and the code
// the pages publish is the pane's own files. TC-RT-033 (packages/sdk) checks that code against
// dash.d.ts and the manifest schema.
import { describe, expect, it } from 'vitest';

import { buildExamples, DEMOS, EXAMPLES, FILE_ORDER, type Sources } from './examples.ts';
import { DESCRIPTION_MAX, TITLE_MAX } from './site.ts';

function page(over: Record<string, unknown> = {}) {
  return JSON.stringify({
    order: 1,
    component: 'PaneClock',
    tag: 'tools',
    name: 'Clock',
    summary: 'The current time.',
    intro: 'A clock.',
    description: 'A clock pane.',
    refresh: null,
    demoNote: null,
    steps: [
      { head: 'Tick.', text: 'Every second.' },
      { head: 'Draw.', text: 'The hands.' },
      { head: 'Pause.', text: 'When hidden.' },
    ],
    more: ['b', 'c', 'd'],
    ...over,
  });
}

function sources(slug: string, over: Record<string, unknown> = {}, manifest?: object): Sources {
  return {
    [`../content/panes/${slug}/page.json`]: page(over),
    [`../content/panes/${slug}/manifest.json`]: JSON.stringify(
      manifest ?? { name: slug, size: { default: [3, 2] } },
    ),
    [`../content/panes/${slug}/component.js`]: 'dash.log(1);\n\n',
    [`../content/panes/${slug}/index.html`]: '<p></p>',
    [`../content/panes/${slug}/style.css`]: 'p {}',
  };
}

const four = (first: Sources) => ({
  ...first,
  ...sources('b', { order: 2, more: ['a', 'c', 'd'] }),
  ...sources('c', { order: 3, more: ['a', 'b', 'd'] }),
  ...sources('d', { order: 4, more: ['a', 'b', 'c'] }),
});

describe('buildExamples', () => {
  it('orders the examples, derives the facts from the manifest and trims the files', () => {
    const list = buildExamples(
      four(
        sources(
          'a',
          { order: 5, more: ['b', 'c', 'd'], refresh: 'Every 15 seconds' },
          {
            name: 'a',
            size: { default: [6, 4] },
            props: { service: {} },
            secrets: { METRICS_TOKEN: {} },
            network: ['api.example.com'],
          },
        ),
      ),
    );
    expect(list.map((e) => e.slug)).toEqual(['b', 'c', 'd', 'a']);
    const a = list[3];
    expect(a?.path).toBe('/panes/a');
    expect(a?.title).toBe('Clock: an example pane with code — Dotpane');
    expect(a?.facts).toEqual([
      { label: 'Size on the grid', value: '6 columns by 4 rows', code: false },
      { label: 'Refreshes', value: 'Every 15 seconds', code: false },
      { label: 'Calls', value: 'api.example.com', code: true },
      { label: 'Keys it needs', value: 'METRICS_TOKEN', code: true },
      { label: 'Props', value: 'service', code: true },
    ]);
    expect(a?.files.map((f) => f.name)).toEqual([...FILE_ORDER]);
    expect(a?.files[0]?.code).toBe('dash.log(1);');
    expect(list[0]?.facts.find((f) => f.label === 'Calls')?.value).toMatch(/no network/);
  });

  it('refuses a missing file, a bad page.json, an unknown "more" and duplicate orders', () => {
    const missing = four(sources('a'));
    delete missing['../content/panes/a/style.css'];
    expect(() => buildExamples(missing)).toThrow('example a: style.css is missing');
    expect(() => buildExamples(four(sources('a', { tag: 'games' })))).toThrow(/page.json/);
    expect(() => buildExamples(four(sources('a', { more: ['b', 'c', 'zz'] })))).toThrow(
      'example a: "more" names zz',
    );
    expect(() => buildExamples(four(sources('a', { more: ['a', 'b', 'c'] })))).toThrow(
      /"more" names a/,
    );
    expect(() => buildExamples(four(sources('a', { order: 2 })))).toThrow(/duplicate order/);
    expect(() => buildExamples(four(sources('a', { name: 'x'.repeat(40) })))).toThrow(/title over/);
  });
});

describe('the published examples', () => {
  it('are the eight demos, each once, with page copy inside the SITE-03 limits', () => {
    expect(EXAMPLES.map((e) => e.page.component).sort()).toEqual([...DEMOS].sort());
    for (const e of EXAMPLES) {
      expect(e.title.length, e.slug).toBeLessThanOrEqual(TITLE_MAX);
      expect(e.page.description.length, e.slug).toBeLessThanOrEqual(DESCRIPTION_MAX);
      expect(e.page.description.length, e.slug).toBeGreaterThanOrEqual(100);
      for (const f of e.files) expect(f.code.trim(), `${e.slug} ${f.name}`).not.toBe('');
    }
  });

  it('publish no secret value: credentials appear only as {{secrets.NAME}} placeholders', () => {
    for (const e of EXAMPLES) {
      const js = e.files.find((f) => f.name === 'component.js')?.code ?? '';
      expect(js, e.slug).not.toMatch(
        /\b(gh[pousr]_[A-Za-z0-9]{20,}|sk_live_|Bearer [A-Za-z0-9._-]{16,})/,
      );
      const declared = Object.keys(
        (
          JSON.parse(e.files.find((f) => f.name === 'manifest.json')?.code ?? '{}') as {
            secrets?: Record<string, unknown>;
          }
        ).secrets ?? {},
      );
      const used = [...js.matchAll(/\{\{secrets\.([A-Z0-9_]+)\}\}/g)].map((m) => m[1]);
      for (const name of used) expect(declared, `${e.slug} uses ${String(name)}`).toContain(name);
    }
  });
});
