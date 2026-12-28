// TC-RT-044: the runtime fires `submit` for a pane's forms, which the frame's sandbox (exactly
// allow-scripts, SEC-06) blocks before the browser fires it. happy-dom doesn't sandbox, so these
// tests stand in for the browser's blocked submission with a requestSubmit that does nothing, and
// check that a browser that does submit gets no second event. TC-E2E-041 runs it in real browsers.
import { Window as HappyWindow } from 'happy-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { installForms } from './forms.ts';

type Win = Window & typeof globalThis;
let happy: HappyWindow | undefined;
afterEach(async () => {
  await happy?.happyDOM.close();
  happy = undefined;
});

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

/** A window with the runtime's form handling and `html` in its body; `blocked` mimics the sandbox. */
function page(html: string, { blocked = true } = {}) {
  happy = new HappyWindow({ url: 'https://uc.test/runtime/v1/b/frame.html' });
  const win = happy as unknown as Win;
  if (blocked)
    Object.defineProperty(win.HTMLFormElement.prototype, 'requestSubmit', {
      configurable: true,
      writable: true,
      value() {
        // The sandboxed browser: no submit event, no navigation.
      },
    });
  installForms(win);
  win.document.body.innerHTML = html;
  const events: { form: string; submitter: string | null }[] = [];
  win.addEventListener('submit', (e) => {
    e.preventDefault();
    const submitter = e.submitter;
    events.push({
      form: (e.target as HTMLFormElement).id,
      submitter: submitter === null ? null : submitter.id,
    });
  });
  const el = (id: string) => {
    const found = win.document.getElementById(id);
    if (found === null) throw new Error(`no #${id}`);
    return found;
  };
  const form = (id: string) => el(id) as HTMLFormElement;
  const input = (id: string) => el(id) as HTMLInputElement;
  const enter = (id: string, init: KeyboardEventInit = {}) =>
    el(id).dispatchEvent(
      new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }),
    );
  return { win, events, el, form, input, enter };
}

describe('forms in a sandboxed pane (TC-RT-044)', () => {
  it('pane code’s requestSubmit fires submit once, with its submitter, after the form checks pass', () => {
    const {
      events,
      el,
      form: formById,
      input,
    } = page(
      '<form id="f"><input id="name" required><button id="add">Add</button><button id="b2" type="button">x</button></form>',
    );
    const form = formById('f');
    form.requestSubmit();
    // A required field is empty: the browser's checks stop it, as a real submission would.
    expect(events).toEqual([]);
    input('name').value = 'milk';
    form.requestSubmit();
    form.requestSubmit(el('add'));
    expect(events).toEqual([
      { form: 'f', submitter: null },
      { form: 'f', submitter: 'add' },
    ]);
    expect(() => {
      form.requestSubmit(el('b2'));
    }).toThrow('not a submit button');
  });

  it('novalidate and formnovalidate skip the checks', () => {
    const { events, el, form } = page(
      '<form id="f" novalidate><input required></form><form id="g"><input required><button id="go" formnovalidate>Go</button></form>',
    );
    form('f').requestSubmit();
    form('g').requestSubmit(el('go'));
    expect(events.map((e) => e.form)).toEqual(['f', 'g']);
  });

  it('a click on a submit button fires submit once; other buttons and prevented clicks don’t', async () => {
    const { win, events, el } = page(
      '<form id="f"><input value="x"><button id="add"><span id="inner">Add</span></button><button id="plain" type="button">Plain</button><button id="off" disabled>Off</button></form><button id="outside">Outside</button>',
    );
    el('inner').click(); // a click on the button's text
    await tick();
    expect(events).toEqual([{ form: 'f', submitter: 'add' }]);
    el('plain').click();
    el('off').click();
    el('outside').click();
    const stop = (e: Event) => {
      e.preventDefault();
    };
    el('add').addEventListener('click', stop);
    el('add').click();
    await tick();
    expect(events).toHaveLength(1);
    el('add').removeEventListener('click', stop);
    win.document.getElementById('add')?.click();
    await tick();
    expect(events).toHaveLength(2);
  });

  it('Enter in the only field of a form without a submit button submits; otherwise it doesn’t', async () => {
    const { events, enter } = page(
      [
        '<form id="one"><input id="a"><input type="checkbox"></form>',
        '<form id="two"><input id="b"><input id="c"></form>',
        '<form id="area"><textarea id="t"></textarea></form>',
      ].join(''),
    );
    enter('a');
    enter('a', { isComposing: true });
    enter('a', { ctrlKey: true });
    enter('b');
    enter('t');
    await tick();
    expect(events).toEqual([{ form: 'one', submitter: null }]);
  });

  it('Enter in a form with a submit button is left to the browser, which clicks that button', async () => {
    const { events, enter } = page('<form id="f"><input id="a"><button id="go">Go</button></form>');
    enter('a');
    await tick();
    expect(events).toEqual([]);
  });

  it('a browser that does submit gets no second event', async () => {
    const { events, el, form } = page(
      '<form id="f"><input value="x"><button id="add">Add</button></form>',
      {
        blocked: false,
      },
    );
    el('add').click();
    form('f').requestSubmit();
    await tick();
    expect(events.map((e) => e.submitter)).toEqual(['add', null]);
  });
});
