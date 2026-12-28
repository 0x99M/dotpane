// A regex lab: matches marked as you type, a table of groups, a replace preview, saved patterns
// and a clickable cheat sheet. Uses the browser's RegExp; the state is kept in dash.storage.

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
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const pattern = /** @type {HTMLInputElement} */ ($('pattern'));
const text = /** @type {HTMLTextAreaElement} */ ($('text'));
const repl = /** @type {HTMLInputElement} */ ($('repl'));
const MAX_SAVED = 40;
const DEFAULT = {
  pattern: '(?<user>[\\w.+-]+)@(?<domain>[\\w-]+\\.[\\w.-]*\\w)',
  flags: 'g',
  text: 'Write to ada@example.com or grace.hopper@example.org.\nNot an address: @example, or user@.\nSupport: help+pane@example.net',
  replace: '$<user> at $<domain>',
};
const EXAMPLES = [
  ['Email address', '[\\w.+-]+@[\\w-]+\\.[\\w.-]*\\w', 'gi'],
  ['ISO date', '\\b(?<year>\\d{4})-(?<month>0[1-9]|1[0-2])-(?<day>0[1-9]|[12]\\d|3[01])\\b', 'g'],
  ['Web address', 'https?:\\/\\/[^\\s/$.?#][^\\s]*', 'gi'],
  ['Hex colour', '#(?:[0-9a-fA-F]{3}){1,2}\\b', 'g'],
  [
    'IPv4 address',
    '\\b(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\b',
    'g',
  ],
  ['Repeated word', '\\b(\\w+)\\s+\\1\\b', 'gi'],
].map(([name, p, f]) => ({ name, pattern: p, flags: f }));
const CHEAT = [
  [
    'Characters',
    [
      ['.', 'any character but a new line (all with s)'],
      ['\\d', 'digit 0–9'],
      ['\\w', 'letter, digit or _'],
      ['\\s', 'space, tab or new line'],
      ['\\D \\W \\S', 'anything but those'],
      ['[abc]', 'one of a, b or c'],
      ['[^abc]', 'anything but a, b or c'],
      ['[a-z]', 'a range'],
      ['\\.', 'a literal dot (escape . * + ? ( ) [ ] { } | \\ ^ $)'],
    ],
  ],
  [
    'Anchors',
    [
      ['^', 'start of the text (of a line with m)'],
      ['$', 'end of the text (of a line with m)'],
      ['\\b', 'edge of a word'],
      ['\\B', 'not the edge of a word'],
    ],
  ],
  [
    'Repeats',
    [
      ['*', '0 or more'],
      ['+', '1 or more'],
      ['?', '0 or 1'],
      ['{3}', 'exactly 3'],
      ['{2,}', '2 or more'],
      ['{2,5}', '2 to 5'],
      ['*? +? ??', 'as few as possible (lazy)'],
    ],
  ],
  [
    'Groups',
    [
      ['(…)', 'capture as $1, $2…'],
      ['(?:…)', 'group without capturing'],
      ['(?<name>…)', 'named capture'],
      ['\\1', 'the same text as group 1'],
      ['\\k<name>', 'the same text as a named group'],
      ['a|b', 'a or b'],
    ],
  ],
  [
    'Look around',
    [
      ['(?=…)', 'followed by'],
      ['(?!…)', 'not followed by'],
      ['(?<=…)', 'preceded by'],
      ['(?<!…)', 'not preceded by'],
    ],
  ],
  [
    'Unicode (u)',
    [
      ['\\p{L}', 'any letter, in any script'],
      ['\\p{Lu}', 'an upper-case letter'],
      ['\\p{N}', 'any number'],
      ['\\u{1F600}', 'a code point'],
    ],
  ],
  [
    'Replace',
    [
      ['$1', 'group 1'],
      ['$<name>', 'a named group'],
      ['$&', 'the whole match'],
      ['$`', 'text before the match'],
      ["$'", 'text after the match'],
      ['$$', 'a dollar sign'],
    ],
  ],
];
let flags = DEFAULT.flags;
/** @type {{ name: string, pattern: string, flags: string }[]} */
let saved = [];
let forced = false;
let timer;
let saveTimer;
/** @type {RegExpExecArray[]} */
let matches = [];

// Names of capturing groups in order: '' for a plain (…), the name for (?<name>…).
function groupNames(src) {
  const names = [];
  let inClass = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') i++;
    else if (inClass) inClass = c !== ']';
    else if (c === '[') inClass = true;
    else if (c === '(') {
      if (src[i + 1] !== '?') names.push('');
      else {
        const m = /^\?<([A-Za-z_$][\w$]*)>/u.exec(src.slice(i + 1));
        if (m) names.push(m[1]);
      }
    }
  }
  return names;
}

// What one match turns into, following the $ rules of String.prototype.replace.
function expand(template, m, input) {
  return template.replace(/\$(\$|&|`|'|\d{1,2}|<([^>]*)>)/gu, (all, t, name) => {
    if (t === '$') return '$';
    if (t === '&') return m[0];
    if (t === '`') return input.slice(0, m.index);
    if (t === "'") return input.slice(m.index + m[0].length);
    if (name !== undefined) return m.groups ? (m.groups[name] ?? '') : all;
    const n = Number(t);
    if (n >= 1 && n < m.length) return m[n] ?? '';
    const one = Number(t[0]);
    if (t.length === 2 && one >= 1 && one < m.length) return (m[one] ?? '') + t[1];
    return all;
  });
}

function drawFlags() {
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-flag]')))
    b.setAttribute('aria-pressed', String(flags.includes(b.dataset.flag)));
}

function drawGroups() {
  const box = $('groups');
  if (matches.length === 0) {
    box.replaceChildren(el('p', 'muted', 'Matches and their groups appear here.'));
    return;
  }
  const names = groupNames(pattern.value);
  const table = el('table');
  const head = el('tr');
  head.append(el('th', '', '#'), el('th', '', 'At'), el('th', '', 'Match'));
  for (let k = 1; k < matches[0].length; k++)
    head.append(el('th', '', names[k - 1] ? `$${k} ${names[k - 1]}` : `$${k}`));
  const body = el('tbody');
  matches.slice(0, 200).forEach((m, i) => {
    const tr = el('tr');
    tr.append(
      el('td', 'num', String(i + 1)),
      el('td', 'num', String(m.index)),
      el('td', 'hit', m[0] === '' ? '(empty)' : m[0]),
    );
    for (let k = 1; k < m.length; k++)
      tr.append(el('td', m[k] === undefined ? 'none' : '', m[k] ?? '–'));
    body.append(tr);
  });
  const thead = el('thead');
  thead.append(head);
  table.append(thead, body);
  box.replaceChildren(table);
  if (matches.length > 200) box.append(el('p', 'muted', `Showing 200 of ${matches.length}.`));
}

function drawReplace(re) {
  const out = $('replaced');
  if (re === null) {
    out.replaceChildren();
    $('repl-sum').textContent = '';
    return;
  }
  const parts = [];
  let pos = 0;
  for (const m of matches) {
    if (m.index < pos) continue;
    parts.push(text.value.slice(pos, m.index), el('mark', '', expand(repl.value, m, text.value)));
    pos = m.index + m[0].length;
  }
  parts.push(text.value.slice(pos));
  out.replaceChildren(...parts);
  const n = matches.length;
  $('repl-sum').textContent =
    `${n} replacement${n === 1 ? '' : 's'}${flags.includes('g') ? '' : ' (only the first: add g for all)'}`;
}

function run() {
  const status = $('status');
  const view = $('view');
  const { re, error } = compile(pattern.value, flags);
  matches = [];
  $('run').hidden = true;
  status.className = 'status';
  if (error || re === null) {
    status.className = error ? 'status bad' : 'status';
    status.textContent = error || 'Type a pattern.';
    view.replaceChildren(text.value);
  } else if (RISKY.test(pattern.value) && !forced) {
    status.className = 'status warn';
    status.textContent = 'A repeated group with a repeat inside can freeze the pane on some text.';
    $('run').hidden = false;
    view.replaceChildren(text.value);
  } else {
    matches = findMatches(re, text.value);
    paint(view, text.value, matches);
    const n = matches.length;
    status.className = n > 0 ? 'status ok' : 'status';
    status.textContent =
      n === 0
        ? 'No match.'
        : `${n >= MAX_MATCHES ? `First ${MAX_MATCHES}` : n} match${n === 1 ? '' : 'es'}`;
  }
  drawGroups();
  drawReplace(re);
}

function later() {
  forced = false;
  clearTimeout(timer);
  timer = setTimeout(run, 150);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const state = { pattern: pattern.value, flags, text: text.value, replace: repl.value };
    dash.storage.set('state', state).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function load(item) {
  pattern.value = item.pattern;
  flags = item.flags;
  drawFlags();
  later();
  setTab('groups');
}

function storeSaved() {
  dash.storage.set('saved', saved).catch((err) => {
    $('status').textContent = `Not saved (${err.code ?? 'error'}).`;
  });
}

function drawSaved() {
  const list = $('saved');
  const item = (s, i) => {
    const li = el('li');
    const open = el('button', 'open');
    open.type = 'button';
    open.append(el('b', '', s.name), el('code', '', `/${s.pattern}/${s.flags}`));
    open.addEventListener('click', () => load(s));
    li.append(open);
    if (i >= 0) {
      const del = el('button', 'del', '×');
      del.type = 'button';
      del.setAttribute('aria-label', `Delete ${s.name}`);
      let armed;
      del.addEventListener('click', () => {
        if (!armed) {
          del.textContent = 'Delete?';
          del.classList.add('armed');
          armed = setTimeout(() => {
            armed = undefined;
            del.textContent = '×';
            del.classList.remove('armed');
          }, 3000);
          return;
        }
        clearTimeout(armed);
        saved.splice(i, 1);
        storeSaved();
        drawSaved();
      });
      li.append(del);
    }
    return li;
  };
  list.replaceChildren(
    ...(saved.length ? saved.map(item) : [el('li', 'none', 'Patterns you save appear here.')]),
    el('li', 'head', 'Examples'),
    ...EXAMPLES.map((s) => item(s, -1)),
  );
}

function drawCheat() {
  const box = $('cheat');
  for (const [title, rows] of CHEAT) {
    box.append(el('h4', '', title));
    const dl = el('dl');
    for (const [token, what] of rows) {
      const b = el('button', 'tok', token);
      b.type = 'button';
      b.title = 'Insert';
      b.addEventListener('click', () => {
        const target = title === 'Replace' ? repl : pattern;
        const at = target.selectionStart ?? target.value.length;
        const end = target.selectionEnd ?? at;
        const insert = token.split(' ')[0].replace('…', '');
        target.value = target.value.slice(0, at) + insert + target.value.slice(end);
        target.focus();
        const caret = at + insert.length - (insert.endsWith(')') && insert.length > 2 ? 1 : 0);
        target.setSelectionRange(caret, caret);
        later();
      });
      const dt = el('dt');
      dt.append(b);
      dl.append(dt, el('dd', '', what));
    }
    box.append(dl);
  }
}

function setTab(tab) {
  pane.dataset.tab = tab;
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
}

for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-flag]')))
  b.addEventListener('click', () => {
    const f = b.dataset.flag;
    flags = flags.includes(f) ? flags.replace(f, '') : `${flags}${f}`;
    drawFlags();
    later();
  });
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => setTab(t.dataset.tab));
pattern.addEventListener('input', later);
text.addEventListener('input', later);
repl.addEventListener('input', later);
$('run').addEventListener('click', () => {
  forced = true;
  run();
});
$('save').addEventListener('click', () => {
  if (pattern.value === '') return;
  const nameBox = /** @type {HTMLInputElement} */ ($('name'));
  const name = nameBox.value.trim().slice(0, 40) || pattern.value.slice(0, 30);
  saved = [{ name, pattern: pattern.value, flags }, ...saved.filter((s) => s.name !== name)].slice(
    0,
    MAX_SAVED,
  );
  nameBox.value = '';
  storeSaved();
  drawSaved();
});
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('replaced').textContent);
    $('repl-sum').textContent = 'Result copied.';
  } catch {
    $('repl-sum').textContent = 'The browser blocked copying here.';
  }
});

/** @type {any} */
let state;
try {
  state = await dash.storage.get('state');
  const list = await dash.storage.get('saved');
  if (Array.isArray(list))
    saved = list
      .filter(
        (s) =>
          typeof s?.name === 'string' &&
          typeof s.pattern === 'string' &&
          typeof s.flags === 'string',
      )
      .slice(0, MAX_SAVED);
} catch (err) {
  dash.log('could not read storage:', err.code ?? err);
}
if (!state || typeof state !== 'object') state = DEFAULT;
pattern.value = typeof state.pattern === 'string' ? state.pattern : DEFAULT.pattern;
text.value = typeof state.text === 'string' ? state.text : DEFAULT.text;
repl.value = typeof state.replace === 'string' ? state.replace : DEFAULT.replace;
flags = typeof state.flags === 'string' ? state.flags.replace(/[^gimsuy]/gu, '') : DEFAULT.flags;
drawFlags();
drawSaved();
drawCheat();
setTab('groups');
run();
