// Tests a JavaScript regular expression as you type: matches are marked in the text, with their
// count and the first match's groups. The pattern, flags and text are kept in dash.storage.

const MAX_MATCHES = 1000;
// A quantified group that itself holds a quantifier, like (a+)+, can take forever on some text.
const RISKY = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)(?:[+*]|\{\d*,)/u;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** @returns {{ re: RegExp | null, error: string }} */
function compile(pattern, flags) {
  if (pattern === '') return { re: null, error: '' };
  try {
    return { re: new RegExp(pattern, flags), error: '' };
  } catch (err) {
    return { re: null, error: String(err.message).replace(/^Invalid regular expression: /u, '') };
  }
}

// All matches, stepping past empty ones so the loop always ends. Without g, only the first.
function findMatches(re, text) {
  const out = [];
  re.lastIndex = 0;
  if (!re.global && !re.sticky) {
    const m = re.exec(text);
    return m ? [m] : out;
  }
  while (out.length < MAX_MATCHES) {
    const m = re.exec(text);
    if (!m) break;
    out.push(m);
    if (!re.global) break;
    if (m[0] === '') {
      const code = text.codePointAt(re.lastIndex) ?? 0;
      re.lastIndex += re.unicode && code > 0xffff ? 2 : 1;
    }
  }
  re.lastIndex = 0;
  return out;
}

function paint(view, text, matches) {
  const parts = [];
  let pos = 0;
  matches.forEach((m, k) => {
    if (m.index < pos) return;
    if (m.index > pos) parts.push(text.slice(pos, m.index));
    if (m[0] === '') {
      const z = el('span', 'zero');
      z.title = `Empty match ${k + 1} at ${m.index}`;
      parts.push(z);
    } else {
      const mark = el('mark', k % 2 ? 'alt' : '', m[0]);
      mark.title = `Match ${k + 1} at ${m.index}`;
      parts.push(mark);
    }
    pos = m.index + m[0].length;
  });
  parts.push(text.slice(pos));
  view.replaceChildren(...parts);
}

const $ = (id) => document.getElementById(id);
const pattern = /** @type {HTMLInputElement} */ ($('pattern'));
const text = /** @type {HTMLTextAreaElement} */ ($('text'));
const DEFAULT = {
  pattern: '\\b(\\d{4})-(\\d{2})-(\\d{2})\\b',
  flags: 'g',
  text: 'Version 1.2 shipped on 2026-11-16.\nThe fix followed on 2026-11-20, and 2026-13-45 is not a real date but still matches.',
};
let flags = DEFAULT.flags;
let forced = false;
let timer;
let saveTimer;

function drawFlags() {
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-flag]')))
    b.setAttribute('aria-pressed', String(flags.includes(b.dataset.flag)));
}

function run() {
  const status = $('status');
  const view = $('view');
  const { re, error } = compile(pattern.value, flags);
  $('run').hidden = true;
  status.className = 'status';
  if (error) {
    status.className = 'status bad';
    status.textContent = error;
    view.replaceChildren(text.value);
    return;
  }
  if (re === null) {
    status.textContent = 'Type a pattern.';
    view.replaceChildren(text.value);
    return;
  }
  if (RISKY.test(pattern.value) && !forced) {
    status.className = 'status warn';
    status.textContent = 'A repeated group with a repeat inside can freeze the pane on some text.';
    $('run').hidden = false;
    view.replaceChildren(text.value);
    return;
  }
  const matches = findMatches(re, text.value);
  paint(view, text.value, matches);
  const n = matches.length;
  const groups = n > 0 ? matches[0].length - 1 : 0;
  status.className = n > 0 ? 'status ok' : 'status';
  status.textContent =
    n === 0
      ? 'No match.'
      : `${n >= MAX_MATCHES ? `First ${MAX_MATCHES}` : n} match${n === 1 ? '' : 'es'}` +
        (groups
          ? ` · ${groups} group${groups === 1 ? '' : 's'} · first: ${matches[0]
              .slice(1)
              .map((g) => (g === undefined ? '–' : `“${g}”`))
              .join(', ')}`
          : '') +
        (flags.includes('g') ? '' : ' · add g for all matches');
}

function later() {
  forced = false;
  clearTimeout(timer);
  timer = setTimeout(run, 150);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const state = { pattern: pattern.value, flags, text: text.value };
    dash.storage.set('state', state).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-flag]')))
  b.addEventListener('click', () => {
    const f = b.dataset.flag;
    flags = flags.includes(f) ? flags.replace(f, '') : `${flags}${f}`;
    drawFlags();
    later();
  });
pattern.addEventListener('input', later);
text.addEventListener('input', later);
$('run').addEventListener('click', () => {
  forced = true;
  run();
});

/** @type {any} */
let stored;
try {
  stored = await dash.storage.get('state');
} catch (err) {
  dash.log('could not read storage:', err.code ?? err);
}
const state = stored && typeof stored === 'object' ? stored : DEFAULT;
pattern.value = typeof state.pattern === 'string' ? state.pattern : DEFAULT.pattern;
text.value = typeof state.text === 'string' ? state.text : DEFAULT.text;
flags = typeof state.flags === 'string' ? state.flags.replace(/[^gimsuy]/gu, '') : DEFAULT.flags;
drawFlags();
run();
