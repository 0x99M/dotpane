// Typing trainer: timed, word-count and passage tests, a chart of the last 30 runs, a keyboard
// heat map of accuracy per key and drills from the weakest keys. Runs in the browser only;
// runs, key counts and settings are kept in dash.storage, written once per finished test.
const COMMON = `the be to of and a in that have it for not on with he as you do at this but his by
from they we say her she or an will my one all would there their what so up out if about who get
which go me when make can like time no just him know take people into year your good some could
them see other than then now look only come its over think also back after use two how our work
first well way even new want because any these give day most us is was are been has had were said
did made find long down very still own why each where much both those such ask never last world
life hand part place case week company system point problem number group fact keep home small
large next early young old great right high different few public same able quick zone jump fox
quiet river value black object level extra size job major quite move equal`.split(/\s+/u);
const PASSAGES = [
  'On the first warm day of spring the whole street seemed to open its windows at once. Someone was practising scales on a piano, a dog barked at a delivery van, and two children chalked a long, crooked road across the pavement, complete with bridges, tunnels and a station for imaginary trains.',
  'A good recipe is a promise and a set of instructions at the same time. It tells you what you will have at the end, and it trusts you to measure, stir and wait. The waiting is the hard part: bread will not rise faster because you watch it, and soup will not thicken because you are hungry.',
  'The lighthouse keeper wrote the weather in a notebook every evening: wind, sea, cloud and the number of ships that passed. After forty years the notebooks filled a whole shelf, and a student from the town came to copy them, because nobody else had measured the coast so patiently for so long.',
  'Learning to type quickly is mostly learning not to look. At first your fingers wander and your eyes drop to the keys, but after a few weeks of steady practice the letters seem to find their own way, and you start to think in words instead of in single, careful presses.',
  'The night train left the city a little after ten. Most passengers slept, a few read under small yellow lamps, and one man stood by the window for hours, watching the lights of farms and villages slide past like slow sparks, until the sky turned grey over the mountains.',
];
const MODES = ['Timed 30 s', 'Timed 60 s', '25 words', '50 words', 'Passage'];
const ROWS = ['qwertyuiop', 'asdfghjkl;', 'zxcvbnm,./'];
const KEEP_RUNS = 30;
const SVG = 'http://www.w3.org/2000/svg';

const $ = (id) => document.getElementById(id);
const box = /** @type {HTMLInputElement} */ ($('type'));
const modeSelect = /** @type {HTMLSelectElement} */ ($('mode'));
const punct = /** @type {HTMLInputElement} */ ($('punct'));
const msg = $('msg');

let tab = 'test';
let mode = 'Timed 30 s';
/** @type {string[] | null} words for a weak-key drill, or null */
let drill = null;
/** @type {HTMLSpanElement[]} */
let spans = [];
let target = '';
let start = 0;
let end = 0;
let pressed = 0;
let wrong = 0;
let lastLength = 0;
let loop = 0;
let finished = false;
/** @type {Record<string, [number, number]>} presses and misses per key in this run */
let runKeys = {};
/** @type {{ at: number, wpm: number, raw: number, acc: number, mode: string }[]} */
let runs = [];
/** @type {Record<string, [number, number]>} */
let keys = {};
const armed = { runs: false, keys: false };

const timed = () => (mode.startsWith('Timed') ? Number(mode.split(' ')[1]) : 0);
const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

function wordList(n, source) {
  const out = [];
  let sentence = 0;
  for (let i = 0; i < n; i += 1) {
    let w = pickOne(source);
    if (w === out[i - 1]) w = pickOne(source);
    if (punct.checked) {
      if (sentence === 0) w = w[0].toUpperCase() + w.slice(1);
      sentence += 1;
      if (i === n - 1 || (sentence > 4 && Math.random() < 0.25)) {
        w += '.';
        sentence = 0;
      } else if (sentence > 2 && Math.random() < 0.12) w += ',';
    }
    out.push(w);
  }
  return out.join(' ');
}

function makeText() {
  if (drill) return wordList(25, drill);
  if (mode === 'Passage') return pickOne(PASSAGES.filter((p) => p !== target));
  const t = timed();
  return wordList(t ? t * 4 : Number(mode.split(' ')[0]), COMMON);
}

function reset() {
  clearInterval(loop);
  target = makeText();
  spans = [...target].map((ch) => {
    const s = document.createElement('span');
    s.textContent = ch;
    return s;
  });
  $('text').replaceChildren(...spans);
  $('text').scrollTop = 0;
  box.value = '';
  box.maxLength = target.length;
  box.disabled = false;
  start = 0;
  end = 0;
  pressed = 0;
  wrong = 0;
  lastLength = 0;
  finished = false;
  runKeys = {};
  if (spans[0]) spans[0].className = 'cur';
  setMsg(
    drill ? 'Drill from your weakest keys. Starts at your first key.' : 'Starts at your first key.',
  );
  stats();
}

function setMsg(text, done = false) {
  msg.textContent = text;
  msg.className = done ? 'msg done' : 'msg';
}

function correct() {
  let n = 0;
  for (let i = 0; i < box.value.length; i += 1) if (box.value[i] === target[i]) n += 1;
  return n;
}

function result() {
  const ms = (end || performance.now()) - start;
  const minutes = Math.max(ms, 1000) / 60_000;
  return {
    ms: start ? ms : 0,
    wpm: start ? Math.round(correct() / 5 / minutes) : 0,
    raw: start ? Math.round(box.value.length / 5 / minutes) : 0,
    acc: pressed ? Math.round(((pressed - wrong) / pressed) * 100) : 100,
  };
}

function stats() {
  const r = result();
  const t = timed();
  $('wpm').textContent = String(r.wpm);
  $('acc').textContent = `${r.acc}%`;
  $('clock').textContent = t
    ? String(Math.max(0, Math.ceil(t - r.ms / 1000)))
    : (r.ms / 1000).toFixed(1);
  $('clock-unit').textContent = t ? 's left' : 's';
  if (t) $('progress').textContent = `${box.value.split(' ').length - 1} words typed`;
  else {
    const all = target.split(' ').length;
    const done = box.value === '' ? 0 : box.value.split(' ').length - 1;
    $('progress').textContent = `${done} of ${all} words`;
  }
  if (t && start && !finished && r.ms >= t * 1000) finish();
}

// Only the letters around the change get a new class, so long texts stay fast.
function paint(from, to) {
  const typed = box.value;
  for (let i = Math.max(0, from - 1); i <= Math.min(spans.length - 1, to + 1); i += 1)
    spans[i].className =
      i < typed.length ? (typed[i] === target[i] ? 'ok' : 'bad') : i === typed.length ? 'cur' : '';
  const cur = spans[typed.length];
  if (cur && typeof cur.scrollIntoView === 'function') cur.scrollIntoView({ block: 'nearest' });
}

function finish() {
  if (finished) return;
  finished = true;
  end = timed() ? start + timed() * 1000 : performance.now();
  clearInterval(loop);
  box.disabled = true;
  const r = result();
  stats();
  if (r.wpm === 0 && pressed < 5) {
    setMsg('Too short to count. Press Restart to try again.');
    return;
  }
  const label = drill ? 'Weak keys' : mode;
  const best = runs.reduce((m, x) => Math.max(m, x.wpm), 0);
  runs = [...runs, { at: Date.now(), wpm: r.wpm, raw: r.raw, acc: r.acc, mode: label }].slice(
    -KEEP_RUNS,
  );
  for (const [k, [n, miss]] of Object.entries(runKeys)) {
    const [n0, m0] = keys[k] ?? [0, 0];
    keys[k] = [n0 + n, m0 + miss];
  }
  setMsg(
    `Done: ${r.wpm} WPM (raw ${r.raw}), ${r.acc}% accuracy${r.wpm > best ? '. New best!' : '.'}`,
    true,
  );
  store('runs', runs);
  store('keys', keys);
  renderHistory();
  renderKeys();
}

function store(key, value) {
  dash.storage.set(key, value).catch((err) => dash.log('not saved:', err.code ?? err));
}

box.addEventListener('input', () => {
  if (finished) return;
  const typed = box.value;
  if (!start && typed.length > 0) {
    start = performance.now();
    setMsg('Keep going…');
    loop = setInterval(stats, 100);
  }
  // Each new key counts once, for the key that should have been pressed.
  for (let i = lastLength; i < typed.length; i += 1) {
    const want = target[i];
    const k = want === ' ' ? 'space' : want.toLowerCase();
    const counts = runKeys[k] ?? [0, 0];
    counts[0] += 1;
    pressed += 1;
    if (typed[i] !== want) {
      counts[1] += 1;
      wrong += 1;
    }
    runKeys[k] = counts;
  }
  paint(Math.min(lastLength, typed.length), Math.max(lastLength, typed.length));
  lastLength = typed.length;
  stats();
  if (typed.length >= target.length) finish();
});
box.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || (e.key === 'Enter' && finished)) {
    e.preventDefault();
    reset();
  }
});
$('text').addEventListener('click', () => box.focus());
$('restart').addEventListener('click', () => {
  reset();
  box.focus();
});

// ---- History ----
function svg(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function renderHistory() {
  const wpms = runs.map((r) => r.wpm);
  const best = Math.max(0, ...wpms);
  const recent = runs.slice(-10);
  const avg = recent.length ? Math.round(recent.reduce((s, r) => s + r.wpm, 0) / recent.length) : 0;
  const acc = recent.length ? Math.round(recent.reduce((s, r) => s + r.acc, 0) / recent.length) : 0;
  $('summary').replaceChildren(
    ...[
      ['Best', `${best} WPM`, 'big'],
      ['Last 10 average', `${avg} WPM`, ''],
      ['Last 10 accuracy', recent.length ? `${acc}%` : '-', ''],
      ['Runs saved', String(runs.length), ''],
    ].map(([label, value, cls]) => {
      const div = document.createElement('div');
      if (cls) div.className = cls;
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      div.append(dt, dd);
      return div;
    }),
  );

  const chart = $('chart');
  const [w, h, left, top, bottom] = [320, 110, 26, 8, 16];
  const ceil = Math.max(20, Math.ceil((best * 1.15) / 10) * 10);
  const y = (v) => top + (h - top - bottom) * (1 - v / ceil);
  const x = (i) => left + (w - left - 8) * (runs.length < 2 ? 0.5 : i / (runs.length - 1));
  const parts = [];
  for (const v of [0, ceil / 2, ceil]) {
    parts.push(svg('line', { x1: left, x2: w - 4, y1: y(v), y2: y(v), class: 'grid' }));
    const label = svg('text', { x: left - 4, y: y(v) + 3, 'text-anchor': 'end' });
    label.textContent = String(v);
    parts.push(label);
  }
  if (runs.length > 0) {
    parts.push(
      svg('polyline', {
        class: 'line',
        points: runs.map((r, i) => `${x(i).toFixed(1)},${y(r.wpm).toFixed(1)}`).join(' '),
      }),
    );
    for (const [i, r] of runs.entries()) {
      const dot = svg('circle', { cx: x(i), cy: y(r.wpm), r: r.wpm === best ? 4 : 2.5 });
      if (r.wpm === best) dot.setAttribute('class', 'best');
      const title = svg('title', {});
      title.textContent = `${r.wpm} WPM, ${r.acc}% (${r.mode})`;
      dot.append(title);
      parts.push(dot);
    }
  } else {
    const empty = svg('text', { x: w / 2, y: h / 2, 'text-anchor': 'middle' });
    empty.textContent = 'Finish a test to start the chart';
    parts.push(empty);
  }
  const axis = svg('text', { x: w - 4, y: h - 3, 'text-anchor': 'end' });
  axis.textContent = `last ${runs.length} runs, oldest left`;
  parts.push(axis);
  chart.replaceChildren(...parts);
  chart.setAttribute(
    'aria-label',
    runs.length
      ? `Words per minute over the last ${runs.length} runs, best ${best}`
      : 'No runs yet',
  );

  const when = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  const items = [...runs].reverse().map((r) => {
    const li = document.createElement('li');
    for (const [text, tag] of [
      [when.format(r.at), 'span'],
      [r.mode, 'span'],
      [`${r.wpm} WPM`, 'b'],
      [`${r.acc}%`, 'b'],
    ]) {
      const cell = document.createElement(tag);
      cell.textContent = text;
      li.append(cell);
    }
    return li;
  });
  if (items.length === 0) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = 'No finished tests yet.';
    items.push(li);
  }
  $('runs').replaceChildren(...items);
}

// ---- Keys ----
function accuracy(k) {
  const [n, miss] = keys[k] ?? [0, 0];
  return n >= 3 ? (n - miss) / n : null;
}

function weakest() {
  return Object.keys(keys)
    .filter((k) => (keys[k][0] ?? 0) >= 5 && accuracy(k) < 1)
    .sort((a, b) => accuracy(a) - accuracy(b))
    .slice(0, 5);
}

function keyCap(k, label, extra = '') {
  const div = document.createElement('div');
  const a = accuracy(k);
  const level = a === null ? '' : a >= 0.98 ? 'k4' : a >= 0.94 ? 'k3' : a >= 0.88 ? 'k2' : 'k1';
  div.className = `key ${extra} ${level}`.trim();
  div.append(label);
  const small = document.createElement('small');
  small.textContent = a === null ? '' : `${Math.round(a * 100)}%`;
  div.append(small);
  const [n, miss] = keys[k] ?? [0, 0];
  div.title = `${label}: ${n} presses, ${miss} missed`;
  return div;
}

function renderKeys() {
  const rows = ROWS.map((row) => {
    const div = document.createElement('div');
    div.className = 'row';
    div.append(...[...row].map((k) => keyCap(k, k.toUpperCase())));
    return div;
  });
  const last = document.createElement('div');
  last.className = 'row';
  last.append(keyCap('space', 'space', 'space'));
  $('kb').replaceChildren(...rows, last);
  const weak = weakest();
  $('kb').setAttribute(
    'aria-label',
    weak.length
      ? `Keyboard accuracy map; weakest keys ${weak.join(', ')}`
      : 'Keyboard accuracy map',
  );
  $('weak').textContent = weak.length
    ? `Weakest: ${weak.map((k) => `${k} ${Math.round(accuracy(k) * 100)}%`).join(' · ')}`
    : 'Type a few tests to find your weakest keys.';
  /** @type {HTMLButtonElement} */ ($('practise')).disabled = weak.length === 0;
}

$('practise').addEventListener('click', () => {
  const letters = weakest().filter((k) => /^[a-z]$/u.test(k));
  const words = COMMON.filter((w) => letters.some((l) => w.includes(l)));
  drill = words.length >= 8 ? words : COMMON;
  tab = 'test';
  showTab();
  reset();
  box.focus();
});

// Destructive buttons ask twice: the first press only arms them for a few seconds.
function twice(id, what, label, clear) {
  const button = /** @type {HTMLButtonElement} */ ($(id));
  button.addEventListener('click', () => {
    if (!armed[what]) {
      armed[what] = true;
      button.textContent = 'Press again to clear';
      setTimeout(() => {
        armed[what] = false;
        button.textContent = label;
      }, 3000);
      return;
    }
    armed[what] = false;
    button.textContent = label;
    clear();
  });
}
twice('clear-runs', 'runs', 'Clear history', () => {
  runs = [];
  store('runs', runs);
  renderHistory();
});
twice('clear-keys', 'keys', 'Reset key stats', () => {
  keys = {};
  store('keys', keys);
  renderKeys();
});

// ---- Tabs and settings ----
function showTab() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  for (const p of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('[data-panel]')
  ))
    p.hidden = p.dataset.panel !== tab;
}

function savePrefs() {
  store('prefs', { mode, punct: punct.checked, tab });
}

for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab ?? 'test';
    showTab();
    savePrefs();
  });
modeSelect.addEventListener('change', () => {
  mode = modeSelect.value;
  drill = null;
  reset();
  savePrefs();
});
punct.addEventListener('change', () => {
  drill = null;
  reset();
  savePrefs();
});
dash.onProps((props) => {
  if (MODES.includes(String(props.mode))) {
    mode = String(props.mode);
    modeSelect.value = mode;
    drill = null;
    reset();
  }
});

// Stored values come back as whatever was saved; keep only well-formed entries.
async function load(key) {
  try {
    return await dash.storage.get(key);
  } catch (err) {
    dash.log(`could not read ${key}:`, err.code ?? err);
    return undefined;
  }
}
/** @type {any} */
const prefs = (await load('prefs')) ?? {};
/** @type {any} */
const savedRuns = await load('runs');
/** @type {any} */
const savedKeys = await load('keys');
const fin = (v) => typeof v === 'number' && Number.isFinite(v);
if (Array.isArray(savedRuns))
  runs = savedRuns
    .filter((r) => r && fin(r.at) && fin(r.wpm) && fin(r.acc))
    .map((r) => ({
      at: r.at,
      wpm: r.wpm,
      raw: fin(r.raw) ? r.raw : r.wpm,
      acc: r.acc,
      mode: String(r.mode ?? ''),
    }))
    .slice(-KEEP_RUNS);
if (savedKeys && typeof savedKeys === 'object')
  for (const [k, v] of Object.entries(savedKeys))
    if (Array.isArray(v) && fin(v[0]) && fin(v[1]) && k.length <= 5) keys[k] = [v[0], v[1]];
mode = MODES.includes(prefs.mode)
  ? prefs.mode
  : MODES.includes(String(dash.props.mode))
    ? String(dash.props.mode)
    : MODES[0];
modeSelect.value = mode;
punct.checked = prefs.punct === true;
tab = ['test', 'history', 'keys'].includes(prefs.tab) ? prefs.tab : 'test';
showTab();
reset();
renderHistory();
renderKeys();
