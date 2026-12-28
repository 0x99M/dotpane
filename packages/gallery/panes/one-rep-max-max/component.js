// One-rep max estimates from seven formulas and their average, a loading table rounded to the
// smallest plate step, and a history per lift (kept in dash.storage, in kg) drawn as a chart.
const SVG = 'http://www.w3.org/2000/svg';
const LB = 0.45359237;
const KEEP = 120;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const $ = (id) => document.getElementById(id);
const weightIn = /** @type {HTMLInputElement} */ ($('weight'));
const repsIn = /** @type {HTMLInputElement} */ ($('reps'));
const dateIn = /** @type {HTMLInputElement} */ ($('date'));
const undo = /** @type {HTMLButtonElement} */ ($('undo'));

// Each formula takes a weight and reps (2–12) and returns the estimated one-rep max.
/** @type {[string, (w: number, r: number) => number][]} */
const FORMULAS = [
  ['Epley', (w, r) => w * (1 + r / 30)],
  ['Brzycki', (w, r) => (w * 36) / (37 - r)],
  ['Lander', (w, r) => (100 * w) / (101.3 - 2.67123 * r)],
  ['Lombardi', (w, r) => w * r ** 0.1],
  ['Mayhew', (w, r) => (100 * w) / (52.2 + 41.9 * Math.exp(-0.055 * r))],
  ["O'Conner", (w, r) => w * (1 + 0.025 * r)],
  ['Wathan', (w, r) => (100 * w) / (48.8 + 53.8 * Math.exp(-0.075 * r))],
];
/** @returns {[string, number][]} */
const estimates = (w, r) => FORMULAS.map(([name, f]) => [name, r === 1 ? w : f(w, r)]);
const average = (w, r) => {
  const all = estimates(w, r).map(([, v]) => v);
  return all.reduce((a, b) => a + b, 0) / all.length;
};

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toDate = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const fmtDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtFull = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

let unit = 'kg';
let step = 2.5;
let lifts = [];
let chosen = '';
let history = {};
let saveTimer;
let undoTimer;

// Weights are kept in kg and shown in the chosen unit.
const show = (kg) => (unit === 'lb' ? kg / LB : kg);
const fromInput = (v) => (unit === 'lb' ? v * LB : v);
const fmt = (kg) => `${Math.round(show(kg) * 10) / 10} ${unit}`;
const roundStep = (v) => Math.round(v / step) * step;
const fmtStep = (v) => String(Math.round(roundStep(v) * 100) / 100);

function readProps(props) {
  unit = props.unit === 'lb' ? 'lb' : 'kg';
  const s = Number(props.step);
  step = Number.isFinite(s) && s >= 0.25 && s <= 25 ? s : 2.5;
  const raw = Array.isArray(props.lifts) ? props.lifts : [];
  const seen = new Set();
  lifts = [];
  for (const item of raw) {
    const name = String(item).trim().slice(0, 40);
    if (name !== '' && !seen.has(name)) {
      seen.add(name);
      lifts.push(name);
    }
  }
  lifts = lifts.slice(0, 8);
  if (lifts.length === 0) lifts = ['Squat'];
  if (!lifts.includes(chosen)) chosen = lifts[0];
}

function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [lift, sets] of Object.entries(value)) {
    if (!Array.isArray(sets)) continue;
    const ok = sets.filter(
      (s) =>
        s &&
        typeof s.d === 'string' &&
        DATE.test(s.d) &&
        Number.isFinite(s.w) &&
        s.w > 0 &&
        Number.isInteger(s.r) &&
        s.r >= 1 &&
        s.r <= 12,
    );
    if (ok.length > 0) out[lift] = ok.map((s) => ({ d: s.d, w: s.w, r: s.r })).slice(-KEEP);
  }
  return out;
}

function read() {
  const w = Number(weightIn.value);
  const r = Number(repsIn.value);
  if (weightIn.value === '' || !Number.isFinite(w) || w <= 0 || w > 2000) return null;
  if (repsIn.value === '' || !Number.isInteger(r) || r < 1 || r > 12) return null;
  return { w: fromInput(w), r };
}

function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('history', history).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 500);
}

function renderTabs(focusName) {
  /** @type {HTMLButtonElement | undefined} */
  let focus;
  $('tabs').replaceChildren(
    ...lifts.map((name) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = name;
      b.setAttribute('aria-pressed', String(name === chosen));
      b.addEventListener('click', () => {
        chosen = name;
        fillFromLast();
        render(name);
      });
      if (name === focusName) focus = b;
      return b;
    }),
  );
  focus?.focus();
}

function renderEstimate() {
  $('weightLabel').textContent = `Weight (${unit})`;
  $('loadHead').textContent = `Load (${unit})`;
  const set = read();
  const rows = $('rows');
  if (set === null) {
    $('avg').textContent = '--';
    $('formulas').replaceChildren();
    rows.replaceChildren();
    return;
  }
  const avg = average(set.w, set.r);
  $('avg').textContent = fmt(avg);
  $('formulas').replaceChildren(
    ...estimates(set.w, set.r).map(([name, v]) => {
      const div = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = name;
      dd.textContent = fmt(v);
      div.append(dt, dd);
      return div;
    }),
  );
  const out = [];
  for (let p = 100; p >= 50; p -= 5) {
    const tr = document.createElement('tr');
    if (p === 100) tr.className = 'top';
    const reps = Math.max(1, Math.round(37 - 36 * (p / 100)));
    for (const text of [`${p}%`, fmtStep(show(avg) * (p / 100)), p === 100 ? '1' : String(reps)]) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    }
    out.push(tr);
  }
  rows.replaceChildren(...out);
}

function el(name, attrs, text) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderHistory() {
  const sets = (history[chosen] ?? []).map((s) => ({ ...s, est: average(s.w, s.r) }));
  const svg = $('chart');
  const box = svg.getBoundingClientRect();
  const W = Math.max(240, Math.round(box.width) || 600);
  const H = Math.max(70, Math.round(box.height) || 110);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  undo.hidden = sets.length === 0;
  if (sets.length === 0) {
    $('best').textContent = `${chosen}: no saved sets yet`;
    $('last').textContent = '';
    svg.replaceChildren(
      el('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle' }, 'Save a set to start the chart'),
    );
    svg.setAttribute('aria-label', `${chosen}: no saved sets`);
    return;
  }
  let best = sets[0];
  for (const s of sets) if (s.est > best.est) best = s;
  const last = sets[sets.length - 1];
  $('best').textContent = `Best ${chosen}: ${fmt(best.est)} on ${fmtFull.format(toDate(best.d))}`;
  $('last').textContent = `Last: ${fmt(last.w)} × ${last.r}`;

  const left = 40;
  const right = 10;
  const top = 8;
  const bottom = 16;
  const ests = sets.map((s) => show(s.est));
  let lo = Math.min(...ests);
  let hi = Math.max(...ests);
  const spread = Math.max(hi - lo, hi * 0.05, 1);
  lo -= spread * 0.15;
  hi += spread * 0.15;
  const t0 = toDate(sets[0].d).getTime();
  const t1 = toDate(last.d).getTime();
  const x = (s) =>
    t1 === t0
      ? (left + W - right) / 2
      : left + ((toDate(s.d).getTime() - t0) / (t1 - t0)) * (W - left - right);
  const y = (v) => top + (1 - (v - lo) / (hi - lo)) * (H - top - bottom);
  const nodes = [];
  for (const v of [hi, (hi + lo) / 2, lo]) {
    const yy = y(v);
    nodes.push(el('line', { x1: left, x2: W - right, y1: yy, y2: yy, class: 'grid' }));
    nodes.push(el('text', { x: left - 4, y: yy + 3, 'text-anchor': 'end' }, String(Math.round(v))));
  }
  nodes.push(el('text', { x: left, y: H - 3 }, fmtDay.format(toDate(sets[0].d))));
  if (sets.length > 1)
    nodes.push(
      el('text', { x: W - right, y: H - 3, 'text-anchor': 'end' }, fmtDay.format(toDate(last.d))),
    );
  if (sets.length > 1)
    nodes.push(
      el('polyline', {
        class: 'line',
        points: sets.map((s) => `${x(s).toFixed(1)},${y(show(s.est)).toFixed(1)}`).join(' '),
      }),
    );
  for (const s of sets) {
    const c = el('circle', {
      cx: x(s).toFixed(1),
      cy: y(show(s.est)).toFixed(1),
      r: s === best ? 4.5 : 3,
      class: s === best ? 'dot best' : 'dot',
    });
    c.append(
      el('title', {}, `${fmtFull.format(toDate(s.d))}: ${fmt(s.w)} × ${s.r}, about ${fmt(s.est)}`),
    );
    nodes.push(c);
  }
  svg.replaceChildren(...nodes);
  svg.setAttribute(
    'aria-label',
    `${chosen}: estimated one-rep max over ${sets.length} saved sets, best ${fmt(best.est)}`,
  );
}

function render(focusName) {
  renderTabs(focusName);
  renderEstimate();
  renderHistory();
}

// The inputs start from the lift's last saved set, or a plain starting point.
function fillFromLast() {
  const sets = history[chosen] ?? [];
  const last = sets[sets.length - 1];
  const w = last ? show(last.w) : unit === 'lb' ? 135 : 60;
  weightIn.value = String(Math.round(w * 10) / 10);
  repsIn.value = String(last ? last.r : 5);
}

function resetUndo() {
  clearTimeout(undoTimer);
  undo.classList.remove('sure');
  undo.textContent = 'Remove last';
}

// The pane frame does not submit forms, so Save is a plain button and Enter is handled here.
function saveSet() {
  const set = read();
  if (set === null) {
    $('last').textContent = 'Type a weight and 1 to 12 reps first.';
    return;
  }
  const d = DATE.test(dateIn.value) ? dateIn.value : dayKey(new Date());
  const sets = [...(history[chosen] ?? []), { d, w: Math.round(set.w * 1000) / 1000, r: set.r }];
  sets.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  history[chosen] = sets.slice(-KEEP);
  persist();
  renderHistory();
}

$('save').addEventListener('click', saveSet);
for (const input of [weightIn, repsIn, dateIn])
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    saveSet();
  });

// Removing asks twice: the first click arms the button for a few seconds.
undo.addEventListener('click', () => {
  if (!undo.classList.contains('sure')) {
    undo.classList.add('sure');
    undo.textContent = 'Click again to remove';
    clearTimeout(undoTimer);
    undoTimer = setTimeout(resetUndo, 4000);
    return;
  }
  resetUndo();
  const sets = history[chosen] ?? [];
  if (sets.length > 0) {
    history = Object.fromEntries(
      Object.entries({ ...history, [chosen]: sets.slice(0, -1) }).filter(([, s]) => s.length > 0),
    );
    persist();
    renderHistory();
  }
});

for (const input of [weightIn, repsIn]) input.addEventListener('input', renderEstimate);

readProps(dash.props);
try {
  history = clean(await dash.storage.get('history'));
} catch (err) {
  dash.log('could not read the history:', err.code ?? err);
}
dateIn.value = dayKey(new Date());
fillFromLast();
render();

dash.onProps((props) => {
  const before = unit;
  readProps(props);
  if (before !== unit) fillFromLast();
  render();
});
dash.onResize(() => renderHistory());
