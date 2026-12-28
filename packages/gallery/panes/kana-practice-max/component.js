// Spaced review of hiragana and katakana in the browser: each kana sits in a box from 0 to 6;
// a right answer moves it up and pushes its next review further out, a wrong one sends it back
// to 0. Progress and two weeks of daily counts are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const BASIC =
  'a i u e o ka ki ku ke ko sa shi su se so ta chi tsu te to na ni nu ne no ha hi fu he ho ma mi mu me mo ya yu yo ra ri ru re ro wa wo n';
const VOICED = 'ga gi gu ge go za ji zu ze zo da ji zu de do ba bi bu be bo pa pi pu pe po';
const HIRA =
  'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ';
const KATA =
  'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲンガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポ';
const READINGS = `${BASIC} ${VOICED}`.split(' ');
const KANA = { hira: [...HIRA], kata: [...KATA] };
// Other common spellings of a reading, accepted when you type it.
const ALSO = { shi: 'si', chi: 'ti', tsu: 'tu', fu: 'hu', ji: 'zi di', zu: 'du', wo: 'o', n: 'nn' };
// Minutes until the next review for each box; box 0 is due straight away.
const WAIT = [0, 10, 60, 8 * 60, 24 * 60, 3 * 24 * 60, 7 * 24 * 60];
// The gojūon chart: indexes into READINGS, -1 for an empty cell.
const LAYOUT = [
  ...Array.from({ length: 7 }, (_, r) => [0, 1, 2, 3, 4].map((c) => r * 5 + c)),
  [35, -1, 36, -1, 37],
  [38, 39, 40, 41, 42],
  [43, -1, -1, -1, 44],
  [45, -1, -1, -1, -1],
];
const VOICED_LAYOUT = Array.from({ length: 5 }, (_, r) =>
  [0, 1, 2, 3, 4].map((c) => 46 + r * 5 + c),
);

const nowMin = () => Math.floor(Date.now() / 60000);
const today = () => new Date().toISOString().slice(0, 10);

/** cards[kana] = [box, dueMinute, right, wrong] */
let cards = {};
/** days[YYYY-MM-DD] = [right, total] */
let days = {};
let pool = [];
let question = null;
let locked = false;
let chartScript = 'hira';

const cardsSaved = /** @type {any} */ (await dash.storage.get('cards').catch(() => undefined));
if (cardsSaved && typeof cardsSaved === 'object')
  for (const [k, v] of Object.entries(cardsSaved))
    if (Array.isArray(v) && v.length === 4 && v.every(Number.isFinite)) cards[k] = v;
const daysSaved = /** @type {any} */ (await dash.storage.get('days').catch(() => undefined));
if (daysSaved && typeof daysSaved === 'object')
  for (const [k, v] of Object.entries(daysSaved))
    if (/^\d{4}-\d{2}-\d{2}$/u.test(k) && Array.isArray(v) && v.every(Number.isFinite)) days[k] = v;

let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const keep = Object.keys(days).sort().slice(-14);
    days = Object.fromEntries(keep.map((k) => [k, days[k]]));
    Promise.all([dash.storage.set('cards', cards), dash.storage.set('days', days)]).catch((err) =>
      dash.log('not saved:', err.code ?? err),
    );
  }, 800);
}

function build() {
  const count = dash.props.voiced === false ? 46 : READINGS.length;
  const script = String(dash.props.script ?? 'Hiragana');
  pool = [];
  for (let i = 0; i < count; i += 1) {
    if (script !== 'Katakana') pool.push({ kana: KANA.hira[i], reading: READINGS[i], i });
    if (script !== 'Hiragana') pool.push({ kana: KANA.kata[i], reading: READINGS[i], i });
  }
  chartScript = script === 'Katakana' ? 'kata' : 'hira';
  next();
  chart();
}

/** Due cards first; then a new kana while fewer than `newAtOnce` are still being learned. */
function choose() {
  const now = nowMin();
  const seen = pool.filter((p) => cards[p.kana]);
  const due = seen.filter((p) => cards[p.kana][1] <= now && p.kana !== question?.kana);
  if (due.length > 0) return due.sort((a, b) => cards[a.kana][1] - cards[b.kana][1])[0];
  const learning = seen.filter((p) => cards[p.kana][0] < 3).length;
  const limit = Math.min(15, Math.max(1, Math.round(Number(dash.props.newAtOnce) || 5)));
  const fresh = pool.find((p) => !cards[p.kana]);
  if (fresh && learning < limit) return fresh;
  // Nothing due: practise ahead with whatever comes up soonest.
  const ahead = seen.filter((p) => p.kana !== question?.kana);
  return ahead.sort((a, b) => cards[a.kana][1] - cards[b.kana][1])[0] ?? fresh ?? pool[0];
}

function say(message, kind = '') {
  $('status').textContent = message;
  $('status').className = `status ${kind}`;
}

function next() {
  locked = false;
  question = choose();
  if (!question) return;
  const mode = $('mode').value;
  const q = question;
  const isNew = !cards[q.kana];
  $('prompt').textContent = mode === 'reverse' ? q.reading : q.kana;
  $('prompt').lang = mode === 'reverse' ? 'en' : 'ja';
  $('prompt').classList.toggle('roman', mode === 'reverse');
  $('typed').hidden = mode !== 'type';
  $('choices').hidden = mode === 'type';
  if (mode === 'type') {
    $('answer').value = '';
    $('answer').focus({ preventScroll: true });
  } else {
    // Wrong options come from the same script, with readings unlike the answer's.
    const same = pool.filter(
      (p) => p.reading !== q.reading && /[ぁ-ゟ]/u.test(p.kana) === /[ぁ-ゟ]/u.test(q.kana),
    );
    const picks = [];
    while (picks.length < 3 && same.length > 0) {
      const [p] = same.splice(Math.floor(Math.random() * same.length), 1);
      if (!picks.some((x) => x.reading === p.reading)) picks.push(p);
    }
    const options = [q, ...picks].sort(() => Math.random() - 0.5);
    $('choices').replaceChildren(
      ...options.map((p) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = mode === 'reverse' ? p.kana : p.reading;
        b.dataset.ok = String(p.reading === q.reading);
        b.addEventListener('click', () => answer(p.reading === q.reading, b));
        return b;
      }),
    );
  }
  say(isNew ? `New: ${q.kana} reads “${q.reading}”.` : 'What is it?', isNew ? 'good' : '');
  stats();
}

function answer(ok, button) {
  if (locked) return;
  locked = true;
  const q = question;
  const c = cards[q.kana] ?? [0, 0, 0, 0];
  c[0] = ok ? Math.min(6, c[0] + 1) : 0;
  c[1] = nowMin() + WAIT[c[0]];
  c[ok ? 2 : 3] += 1;
  cards[q.kana] = c;
  const d = days[today()] ?? [0, 0];
  days[today()] = [d[0] + (ok ? 1 : 0), d[1] + 1];
  for (const b of $('choices').children) {
    b.disabled = true;
    if (b.dataset.ok === 'true') b.classList.add('right');
  }
  if (button && !ok) button.classList.add('wrong');
  say(ok ? 'Right!' : `${q.kana} is “${q.reading}”.`, ok ? 'good' : 'bad');
  save();
  stats();
  chart();
  setTimeout(next, ok ? 700 : 1800);
}

function stats() {
  const now = nowMin();
  const seen = pool.filter((p) => cards[p.kana]);
  const due = seen.filter((p) => cards[p.kana][1] <= now).length;
  const known = seen.filter((p) => cards[p.kana][0] >= 3).length;
  const d = days[today()] ?? [0, 0];
  const pct = d[1] ? Math.round((d[0] / d[1]) * 100) : 0;
  $('stats').textContent =
    `Known ${known} of ${pool.length} · seen ${seen.length} · due now ${due} · today ${d[1]} answers${d[1] ? `, ${pct}% right` : ''}`;
}

function chart() {
  const count = dash.props.voiced === false ? 46 : READINGS.length;
  const rows = count > 46 ? [...LAYOUT, ...VOICED_LAYOUT] : LAYOUT;
  const grid = $('grid');
  grid.replaceChildren();
  grid.style.gridTemplateColumns = `repeat(${rows.length}, minmax(0, 1fr))`;
  for (const row of rows)
    for (const i of row) {
      const cell = document.createElement('span');
      if (i >= 0) {
        const kana = KANA[chartScript][i];
        const c = cards[kana];
        const box = c ? c[0] : -1;
        cell.className = `cell l${box < 0 ? 0 : box < 3 ? 1 : box < 5 ? 3 : 5}`;
        cell.textContent = kana;
        const rest = document.createElement('small');
        rest.textContent = READINGS[i];
        cell.append(rest);
        cell.title = c
          ? `${kana} ${READINGS[i]}: box ${c[0]} of 6, ${c[2]} right, ${c[3]} wrong`
          : `${kana} ${READINGS[i]}: not seen yet`;
      } else cell.className = 'cell empty';
      grid.append(cell);
    }
  for (const s of ['hira', 'kata'])
    $(`chart-${s}`).setAttribute('aria-pressed', String(s === chartScript));
  drawDays();
}

function drawDays() {
  const svg = $('days');
  const NS = 'http://www.w3.org/2000/svg';
  svg.replaceChildren();
  const list = Array.from({ length: 14 }, (_, k) => {
    const date = new Date(Date.now() - (13 - k) * 86400000).toISOString().slice(0, 10);
    return days[date] ?? [0, 0];
  });
  const top = Math.max(10, ...list.map((d) => d[1]));
  list.forEach(([right, total], k) => {
    for (const [value, cls] of [
      [total, 'all'],
      [right, 'ok'],
    ]) {
      const h = (value / top) * 56;
      const r = /** @type {SVGElement} */ (document.createElementNS(NS, 'rect'));
      r.setAttribute('x', String(k * 10 + 1));
      r.setAttribute('y', String(58 - h));
      r.setAttribute('width', '8');
      r.setAttribute('height', String(Math.max(h, value ? 1 : 0)));
      r.setAttribute('class', cls);
      svg.append(r);
    }
  });
  const sum = list.reduce((a, d) => a + d[1], 0);
  svg.setAttribute('aria-label', `${sum} answers in the last 14 days`);
}

function tab(which) {
  for (const v of ['practice', 'chart']) {
    $(`tab-${v}`).setAttribute('aria-selected', String(v === which));
    $(`view-${v}`).hidden = v !== which;
  }
}

const normal = (s) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/gu, '');
$('typed').addEventListener('submit', (e) => {
  e.preventDefault();
  if (locked) return;
  const got = normal($('answer').value);
  if (got === '') return;
  const want = question.reading;
  answer(got === want || (ALSO[want] ?? '').split(' ').includes(got), null);
});
$('mode').addEventListener('change', next);
$('tab-practice').addEventListener('click', () => tab('practice'));
$('tab-chart').addEventListener('click', () => tab('chart'));
for (const s of ['hira', 'kata'])
  $(`chart-${s}`).addEventListener('click', () => {
    chartScript = s;
    chart();
  });
let resetTimer = 0;
$('reset').addEventListener('click', () => {
  // Ask once in the pane before wiping the progress.
  if ($('reset').textContent !== 'Click again to reset') {
    $('reset').textContent = 'Click again to reset';
    resetTimer = setTimeout(() => ($('reset').textContent = 'Reset progress'), 3000);
    return;
  }
  clearTimeout(resetTimer);
  $('reset').textContent = 'Reset progress';
  cards = {};
  days = {};
  save();
  question = null;
  next();
  chart();
});

build();
dash.onProps(build);
