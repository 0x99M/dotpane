// A text toolkit: deep counts, case changes, Base64/URL/HTML encoding, JSON format and check,
// and find-and-replace. Everything runs on the text in the pane; the input is kept in storage.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX_SAVE = 60000; // characters; one storage value holds at most 64 KB
const segmenter = (granularity) =>
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity }) : null;
const graphemes = segmenter('grapheme');
const wordSeg = segmenter('word');
const sentenceSeg = segmenter('sentence');
const number = new Intl.NumberFormat('en');
const STOP = new Set(
  'a an and are as at be but by for from has have he her his i in is it its of on or our she so that the their them they this to was we were with you your not no do did can will would'.split(
    ' ',
  ),
);
let wpm = 238;
let tab = 'count';

const [storedText, storedTab] = /** @type {any[]} */ (
  await Promise.all([
    dash.storage.get('text').catch(() => undefined),
    dash.storage.get('tab').catch(() => undefined),
  ])
);
if (typeof storedText === 'string') $('input').value = storedText;
if (['count', 'case', 'encode', 'json', 'replace'].includes(storedTab)) tab = storedTab;

const wordsOf = (text) =>
  wordSeg
    ? [...wordSeg.segment(text)].filter((s) => s.isWordLike).map((s) => s.segment)
    : (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []);
const charCount = (text) => (graphemes ? [...graphemes.segment(text)].length : [...text].length);

function duration(minutes) {
  const s = Math.round(minutes * 60);
  if (s < 60) return `${s} sec`;
  const m = Math.round(minutes);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

function drawCount() {
  const text = $('input').value;
  const words = wordsOf(text);
  const lower = words.map((w) => w.toLowerCase());
  const unique = new Set(lower);
  const sentences = sentenceSeg
    ? [...sentenceSeg.segment(text)].filter((s) => /[\p{L}\p{N}]/u.test(s.segment)).length
    : text.split(/[.!?]+\s/).filter((s) => /[\p{L}\p{N}]/u.test(s)).length;
  const longest = words.reduce((a, w) => (charCount(w) > charCount(a) ? w : a), '');
  const avg = words.length ? words.reduce((a, w) => a + charCount(w), 0) / words.length : 0;
  const stats = [
    ['Words', number.format(words.length), true],
    ['Reading time', duration(words.length / wpm), true],
    ['Speaking time', duration(words.length / 150)],
    ['Characters', number.format(charCount(text))],
    ['No spaces', number.format(charCount(text.replace(/\s+/g, '')))],
    ['Sentences', number.format(sentences)],
    ['Paragraphs', number.format(text.split(/\n\s*\n/).filter((p) => p.trim()).length)],
    ['Lines', number.format(text === '' ? 0 : text.split('\n').length)],
    ['Unique words', number.format(unique.size)],
    ['Average word', `${avg.toFixed(1)} letters`],
    ['Words a sentence', sentences ? (words.length / sentences).toFixed(1) : '0'],
    ['Longest word', longest || '—'],
  ];
  $('stats').replaceChildren(
    ...stats.map(([label, value, big]) => {
      const div = document.createElement('div');
      if (big) div.className = 'big';
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      dd.title = value;
      div.append(dt, dd);
      return div;
    }),
  );
  const freq = new Map();
  for (const w of lower) if (!STOP.has(w) && w.length > 1) freq.set(w, (freq.get(w) ?? 0) + 1);
  const top = [...freq].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10);
  const most = top[0]?.[1] ?? 1;
  $('top').replaceChildren(
    ...top.map(([w, n]) => {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = w;
      const bar = document.createElement('i');
      bar.style.width = `${(n / most) * 100}%`;
      const c = document.createElement('b');
      c.textContent = String(n);
      li.append(label, bar, c);
      return li;
    }),
  );
  if (top.length === 0) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = 'Words you use most appear here.';
    $('top').append(li);
  }
}

// Case changes split text into words at spaces, punctuation and camelCase humps.
const parts = (s) =>
  s
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
const perLine = (text, fn) => text.split('\n').map(fn).join('\n');
const SMALL = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'but',
  'by',
  'for',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'via',
]);

const toBase64 = (text) => {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const fromBase64 = (text) => {
  const clean = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(clean.padEnd(Math.ceil(clean.length / 4) * 4, '='));
  return new TextDecoder('utf-8', { fatal: true }).decode(
    Uint8Array.from(bin, (c) => c.charCodeAt(0)),
  );
};
const sortKeys = (v) =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v !== null && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sortKeys(v[k])]),
        )
      : v;

function describe(v) {
  if (Array.isArray(v)) return `an array of ${v.length}`;
  if (v !== null && typeof v === 'object') return `an object with ${Object.keys(v).length} keys`;
  return `a ${v === null ? 'null' : typeof v}`;
}

// Each returns the new text, or throws an Error whose message is shown.
const OPS = {
  upper: (t) => t.toUpperCase(),
  lower: (t) => t.toLowerCase(),
  title: (t) =>
    perLine(t, (line) =>
      line.replace(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu, (w, i) =>
        i > 0 && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : cap(w),
      ),
    ),
  sentence: (t) =>
    t.toLowerCase().replace(/(^\s*|[.!?]\s+|\n\s*)(\p{L})/gu, (_, a, b) => a + b.toUpperCase()),
  camel: (t) =>
    perLine(t, (l) =>
      parts(l)
        .map((w, i) => (i ? cap(w) : w.toLowerCase()))
        .join(''),
    ),
  pascal: (t) => perLine(t, (l) => parts(l).map(cap).join('')),
  snake: (t) => perLine(t, (l) => parts(l).join('_').toLowerCase()),
  kebab: (t) => perLine(t, (l) => parts(l).join('-').toLowerCase()),
  constant: (t) => perLine(t, (l) => parts(l).join('_').toUpperCase()),
  b64e: toBase64,
  b64d: (t) => {
    try {
      return fromBase64(t);
    } catch {
      throw new Error('That is not Base64 of UTF-8 text');
    }
  },
  urle: (t) => encodeURIComponent(t),
  urld: (t) => {
    try {
      return decodeURIComponent(t.replace(/\+/g, ' '));
    } catch {
      throw new Error('That has a broken %-escape');
    }
  },
  htmle: (t) =>
    t.replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    ),
  jsonf: (t) => JSON.stringify(JSON.parse(t), null, 2),
  jsonm: (t) => JSON.stringify(JSON.parse(t)),
  jsons: (t) => JSON.stringify(sortKeys(JSON.parse(t)), null, 2),
};

function setStatus(text, kind) {
  $('status').textContent = text;
  $('status').className = `status ${kind ?? ''}`;
}

function run(op) {
  const text = $('input').value;
  try {
    const out = OPS[op](text);
    $('output').value = out;
    if (op.startsWith('json')) setStatus(`Valid JSON: ${describe(JSON.parse(text))}`, 'ok');
    else setStatus(`${number.format(charCount(out))} characters`);
  } catch (err) {
    $('output').value = '';
    setStatus(err instanceof SyntaxError ? `Not valid JSON: ${err.message}` : err.message, 'bad');
  }
}

function replaceAll() {
  const text = $('input').value;
  const find = $('find').value;
  if (find === '') return setStatus('Type something to find', 'bad');
  let source = $('regex').checked ? find : find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if ($('word').checked) source = `\\b(?:${source})\\b`;
  let re;
  try {
    re = new RegExp(source, `g${$('case').checked ? '' : 'i'}u`);
  } catch (err) {
    return setStatus(`Not a valid pattern: ${err.message}`, 'bad');
  }
  const n = text.match(re)?.length ?? 0;
  const replacement = $('with').value;
  // With Regex on, $1 and $& work as in JavaScript; otherwise the replacement is literal.
  const out = $('regex').checked
    ? text.replace(re, replacement)
    : text.replace(re, () => replacement);
  $('output').value = out;
  setStatus(n === 0 ? 'No matches' : `${n} replaced`, n === 0 ? 'bad' : 'ok');
}

function showTab() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  for (const p of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('[data-panel]')
  ))
    p.hidden = p.dataset.panel !== tab;
  $('tools').hidden = tab === 'count';
  $('count-view').hidden = tab !== 'count';
  $('out-view').hidden = tab === 'count';
  if (tab === 'count') drawCount();
}

const timers = {};
function save(key, value) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => {
    dash.storage.set(key, value).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1500);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    $('output').select();
    let ok;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    return ok;
  }
}

for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab;
    setStatus('');
    save('tab', tab);
    showTab();
  });
$('tools').addEventListener('click', (e) => {
  const button = e.target.closest('button[data-op]');
  if (button) run(button.dataset.op);
});
$('replace').addEventListener('submit', (e) => {
  e.preventDefault();
  replaceAll();
});
$('input').addEventListener('input', () => {
  if (tab === 'count') drawCount();
  const text = $('input').value;
  if (text.length > MAX_SAVE) setStatus('Too long to keep after a reload', 'bad');
  else save('text', text);
});
$('use').addEventListener('click', () => {
  $('input').value = $('output').value;
  $('input').dispatchEvent(new Event('input'));
  setStatus('Moved to the input');
});
$('copy').addEventListener('click', async () => {
  setStatus((await copyText($('output').value)) ? 'Copied' : 'Copy blocked: select and copy', 'ok');
});
function applyProps(props) {
  const n = Number(props.wpm);
  wpm = Number.isFinite(n) && n >= 50 ? Math.min(n, 1000) : 238;
  if (tab === 'count') drawCount();
}
dash.onProps(applyProps);
applyProps(dash.props);
showTab();
