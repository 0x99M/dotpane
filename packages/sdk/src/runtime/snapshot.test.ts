// TC-RT-050 (FR-16.2, FR-16.3): the copy a pane's picture is drawn from. The drawing itself needs a
// real browser and is covered end to end (TC-SH-E2E-001); here, what goes into it.
import { afterEach, describe, expect, it } from 'vitest';

import { BOOT, Frame } from './frame-testing.ts';
import { blank, prepareCopy } from './snapshot.ts';

let frame: Frame;
afterEach(async () => {
  await frame.close();
});

const PANE = `
  <h2>Revenue</h2>
  <p id="total" data-dash-private>$48,210 from Ana</p>
  <ul data-dash-private><li>Ship <b>v2</b></li><li><input id="task" value="x"></li></ul>
  <input id="city" value="">
  <input id="pw" type="password" value="">
  <input id="done" type="checkbox">
  <textarea id="note"></textarea>
  <canvas id="chart" width="40" height="20"></canvas>
  <img id="local" src="data:image/png;base64,AAAA">
  <img id="remote" src="https://example.com/a.png" class="art">
  <script>window.ran = true</script>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope">
  <iframe src="about:blank"></iframe>
`;

function setUp() {
  frame = new Frame();
  const doc = frame.win.document;
  doc.body.innerHTML = PANE;
  (doc.getElementById('city') as HTMLInputElement).value = 'Lisbon';
  (doc.getElementById('pw') as HTMLInputElement).value = 'hunter22';
  (doc.getElementById('done') as HTMLInputElement).checked = true;
  (doc.getElementById('note') as HTMLTextAreaElement).value = 'call the bank';
  (doc.getElementById('task') as HTMLInputElement).value = 'Book flights';
  return doc;
}

const dataUrlOf = (element: Element) =>
  element.id === 'chart'
    ? 'data:image/png;base64,CHART'
    : element.getAttribute('src')?.startsWith('data:') === true
      ? (element.getAttribute('src') ?? undefined)
      : undefined;

describe('a pane picture’s copy', () => {
  it('TC-RT-050 blanks and blurs private values only when asked', () => {
    const doc = setUp();
    const hidden = prepareCopy(doc, true, dataUrlOf);
    const total = hidden.querySelector('#total');
    expect(total?.textContent).toBe('$00,000 0000 000');
    expect(total?.getAttribute('style')).toContain('blur(');
    expect(hidden.querySelector('ul')?.textContent).toBe('0000 00');
    expect(hidden.querySelector('#task')?.getAttribute('value')).toBe('0000 0000000');
    expect(hidden.querySelector('h2')?.textContent).toBe('Revenue');
    expect(hidden.querySelector('#city')?.getAttribute('value')).toBe('Lisbon');

    const shown = prepareCopy(doc, false, dataUrlOf);
    expect(shown.querySelector('#total')?.textContent).toBe('$48,210 from Ana');
    expect(shown.querySelector('#total')?.getAttribute('style')).toBeNull();
    // The live page is never changed.
    expect(doc.getElementById('total')?.textContent).toBe('$48,210 from Ana');
    expect(doc.getElementById('total')?.getAttribute('style')).toBeNull();
  });

  it('TC-RT-050 keeps what was typed, but never a password', () => {
    const copy = prepareCopy(setUp(), false, dataUrlOf);
    expect(copy.querySelector('#city')?.getAttribute('value')).toBe('Lisbon');
    expect(copy.querySelector('#pw')?.getAttribute('value')).toBe('');
    expect(copy.querySelector('#done')?.hasAttribute('checked')).toBe(true);
    expect(copy.querySelector('#note')?.textContent).toBe('call the bank');
  });

  it('TC-RT-050 draws canvases as images, keeps copyable images, boxes the rest, drops scripts', () => {
    const copy = prepareCopy(setUp(), false, dataUrlOf);
    expect(copy.querySelector('canvas')).toBeNull();
    expect(copy.querySelector('img#chart')?.getAttribute('src')).toBe(
      'data:image/png;base64,CHART',
    );
    expect(copy.querySelector('#local')?.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(copy.querySelector('#remote')).toBeNull();
    expect(copy.querySelector('span.art')?.getAttribute('style')).toContain('background');
    expect(copy.querySelector('script, link, iframe')).toBeNull();
    expect(copy.innerHTML).not.toContain('https://example.com');
  });

  it('TC-RT-050 blank keeps punctuation and length', () => {
    expect(blank('€1.299,00 — Zoë')).toBe('€0.000,00 — 000');
  });
});

describe('the snapshot message', () => {
  it('TC-RT-050 is answered exactly once, with a refusal before boot', async () => {
    frame = new Frame();
    const port = frame.channel();
    frame.post({ type: 'dp:init', protocol: 1 }, frame.parent, [port]);
    const host = (port as MessagePort & { host: MessagePort }).host;
    host.postMessage({ type: 'snapshot', id: 7, scale: 2, hidePrivate: true });
    expect(await frame.waitFor((m) => m.type === 'snapshot')).toEqual({
      type: 'snapshot',
      id: 7,
      ok: false,
    });
    host.postMessage(BOOT);
    await frame.waitFor((m) => m.type === 'ready');
    host.postMessage({ type: 'snapshot', id: 8, scale: 1, hidePrivate: false });
    // happy-dom can't draw an SVG image, so the booted frame refuses too; a browser answers
    // with a PNG (TC-SH-E2E-001).
    const reply = await frame.waitFor((m) => m.type === 'snapshot' && m.id === 8);
    expect(reply).toMatchObject({ type: 'snapshot', id: 8 });
    expect(frame.received.filter((m) => m.type === 'snapshot')).toHaveLength(2);
  });
});
