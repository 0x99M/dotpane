// A food diary by meal: calories and protein, carbs and fat per entry, on any of the last 60
// days, against targets from the props, with a macro split, a 7-day chart and recent foods to
// add again. Entries are kept in dash.storage as compact rows. No network.
const SVG = 'http://www.w3.org/2000/svg';
const KEEP_DAYS = 60;
const MAX_BYTES = 60000;
const MEALS = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
const MACROS = [
  { key: 'p', name: 'Protein', kcal: 4 },
  { key: 'c', name: 'Carbs', kcal: 4 },
  { key: 'f', name: 'Fat', kcal: 9 },
];
const $ = (id) => document.getElementById(id);
const input = (id) => /** @type {HTMLInputElement} */ ($(id));
const mealSel = /** @type {HTMLSelectElement} */ ($('meal'));
const food = input('food');
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const fmt = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const fmtWeekday = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow' });
const clamp = (v, min, max) => Math.min(Math.max(v, min), max);
const num = (v, fallback, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) ? clamp(Math.round(n), min, max) : fallback;
};

function targetsOf(props) {
  return {
    kcal: num(props.kcal, 2000, 500, 10000),
    p: num(props.protein, 120, 0, 1000),
    c: num(props.carbs, 230, 0, 1500),
    f: num(props.fat, 70, 0, 1000),
  };
}

// Stored rows are [isoTime, meal, name, kcal, protein, carbs, fat].
function fromRows(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const row of value) {
    if (!Array.isArray(row) || row.length < 4) continue;
    const at = String(row[0]);
    const time = Date.parse(at);
    const kcal = Number(row[3]);
    if (!Number.isFinite(time) || !Number.isFinite(kcal) || typeof row[2] !== 'string') continue;
    out.push({
      at,
      day: dayKey(new Date(time)),
      meal: clamp(Math.trunc(Number(row[1])) || 0, 0, 3),
      name: row[2].slice(0, 60),
      kcal: clamp(Math.round(kcal), 0, 5000),
      p: clamp(Number(row[4]) || 0, 0, 500),
      c: clamp(Number(row[5]) || 0, 0, 500),
      f: clamp(Number(row[6]) || 0, 0, 500),
    });
  }
  return out;
}

const toRows = (list) => list.map((e) => [e.at, e.meal, e.name, e.kcal, e.p, e.c, e.f]);

let targets = targetsOf(dash.props);
let entries = [];
try {
  entries = fromRows(await dash.storage.get('diary'));
} catch (err) {
  dash.log('could not read the diary:', err.code ?? err);
}
let shown = today();
let timer;

// Keeps 60 days and stays under the 64 KB a stored value may hold, dropping the oldest first.
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(today(), -KEEP_DAYS + 1));
    entries = entries.filter((e) => e.day >= oldest);
    let rows = toRows(entries);
    while (rows.length > 0 && JSON.stringify(rows).length > MAX_BYTES) {
      rows = rows.slice(Math.ceil(rows.length / 20));
      entries = entries.slice(entries.length - rows.length);
    }
    dash.storage.set('diary', rows).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

function totals(key) {
  const t = { kcal: 0, p: 0, c: 0, f: 0 };
  for (const e of entries)
    if (e.day === key) {
      t.kcal += e.kcal;
      t.p += e.p;
      t.c += e.c;
      t.f += e.f;
    }
  return t;
}

function dayLabel(d) {
  const diff = Math.round((today().getTime() - d.getTime()) / 86400000);
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : fmtDay.format(d);
}

function mealForNow() {
  const h = new Date().getHours();
  return h < 11 ? 0 : h < 16 ? 1 : h < 21 ? 2 : 3;
}

function addEntry(item) {
  const key = dayKey(shown);
  const at = key === dayKey(today()) ? new Date() : new Date(shown.getTime() + 12 * 3600000);
  entries.push({ ...item, at: at.toISOString(), day: key, meal: Number(mealSel.value) || 0 });
  save();
  render();
}

function addFromForm() {
  const name = food.value.trim().slice(0, 60);
  const kcalIn = input('kcal');
  const kcal = Number(kcalIn.value);
  const okName = name !== '';
  const okKcal = kcalIn.value.trim() !== '' && Number.isFinite(kcal) && kcal >= 0 && kcal <= 5000;
  food.setAttribute('aria-invalid', String(!okName));
  kcalIn.setAttribute('aria-invalid', String(!okKcal));
  if (!okName) return food.focus();
  if (!okKcal) return kcalIn.focus();
  const grams = (id) => {
    const v = Number(input(id).value);
    return Number.isFinite(v) ? clamp(Math.round(v * 10) / 10, 0, 500) : 0;
  };
  addEntry({ name, kcal: Math.round(kcal), p: grams('p'), c: grams('c'), f: grams('f') });
  for (const id of ['food', 'kcal', 'p', 'c', 'f']) input(id).value = '';
  food.focus();
}

const macroText = (e) =>
  e.p || e.c || e.f ? `P ${fmt.format(e.p)} · C ${fmt.format(e.c)} · F ${fmt.format(e.f)}` : '';

function renderMeals() {
  const key = dayKey(shown);
  const day = entries.filter((e) => e.day === key);
  const parts = [];
  MEALS.forEach((meal, m) => {
    const items = day.filter((e) => e.meal === m);
    const h = document.createElement('h3');
    const a = document.createElement('span');
    a.textContent = meal;
    const b = document.createElement('span');
    b.textContent = `${fmt.format(items.reduce((s, e) => s + e.kcal, 0))} kcal`;
    h.append(a, b);
    parts.push(h);
    if (items.length === 0) {
      const p = document.createElement('p');
      p.className = 'none';
      p.textContent = 'Nothing yet';
      parts.push(p);
      return;
    }
    const ul = document.createElement('ul');
    for (const e of items) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'name';
      name.dataset.dashPrivate = '';
      name.textContent = e.name;
      name.title = macroText(e) || e.name;
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.textContent = `${fmt.format(e.kcal)} kcal`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Remove ${e.name} from ${meal}`);
      remove.addEventListener('click', () => {
        entries = entries.filter((x) => x !== e);
        save();
        render();
        food.focus();
      });
      li.append(name, meta, remove);
      ul.append(li);
    }
    parts.push(ul);
  });
  $('meals').replaceChildren(...parts);
}

function renderRecent() {
  const seen = new Set();
  const recent = [];
  for (let i = entries.length - 1; i >= 0 && recent.length < 8; i -= 1) {
    const e = entries[i];
    const k = e.name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    recent.push(e);
  }
  $('recent').replaceChildren(
    ...recent.map((e) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = `+ ${e.name}`;
      b.title = `${e.name}, ${fmt.format(e.kcal)} kcal`;
      b.setAttribute('aria-label', `Add ${e.name} again, ${fmt.format(e.kcal)} kcal`);
      b.addEventListener('click', () =>
        addEntry({ name: e.name, kcal: e.kcal, p: e.p, c: e.c, f: e.f }),
      );
      return b;
    }),
  );
}

function targetRow(label, value, goal, unit, cls) {
  const wrap = document.createElement('div');
  wrap.className = 'target';
  const top = document.createElement('div');
  const name = document.createElement('span');
  if (cls) {
    const dot = document.createElement('span');
    dot.className = `dot ${cls}`;
    name.append(dot);
  }
  name.append(label);
  const n = document.createElement('span');
  n.className = 'num';
  n.textContent =
    goal > 0
      ? `${fmt.format(value)} / ${fmt.format(goal)} ${unit}`
      : `${fmt.format(value)} ${unit}`;
  top.append(name, n);
  const bar = document.createElement('div');
  bar.className = 'track-bar';
  const fill = document.createElement('span');
  fill.style.width = `${goal > 0 ? Math.min(100, Math.round((value / goal) * 100)) : 0}%`;
  bar.append(fill);
  wrap.append(top, bar);
  return wrap;
}

function renderSummary() {
  const t = totals(dayKey(shown));
  $('sum').textContent =
    t.kcal <= targets.kcal
      ? `${fmt.format(targets.kcal - t.kcal)} kcal left`
      : `${fmt.format(t.kcal - targets.kcal)} kcal over`;
  $('donutKcal').textContent = fmt.format(t.kcal);
  const R = 38;
  const C = 2 * Math.PI * R;
  const parts = MACROS.map((m) => t[m.key] * m.kcal);
  const sum = parts.reduce((a, b) => a + b, 0);
  let start = 0;
  const arcs = [];
  parts.forEach((v, i) => {
    if (sum <= 0 || v <= 0) return;
    const len = (v / sum) * C;
    const c = document.createElementNS(SVG, 'circle');
    c.setAttribute('class', `arc m${i}`);
    c.setAttribute('cx', '50');
    c.setAttribute('cy', '50');
    c.setAttribute('r', String(R));
    c.setAttribute('stroke-dasharray', `${len} ${C}`);
    c.setAttribute('stroke-dashoffset', String(-start));
    start += len;
    arcs.push(c);
  });
  $('arcs').replaceChildren(...arcs);
  const share = (i) => (sum > 0 ? Math.round((parts[i] / sum) * 100) : 0);
  $('donut').setAttribute(
    'aria-label',
    sum > 0
      ? `${fmt.format(t.kcal)} kcal; calories from protein ${share(0)}%, carbs ${share(1)}%, fat ${share(2)}%`
      : `${fmt.format(t.kcal)} kcal; no macros logged`,
  );
  $('targets').replaceChildren(
    targetRow('Calories', t.kcal, targets.kcal, 'kcal', ''),
    ...MACROS.map((m, i) => targetRow(m.name, Math.round(t[m.key]), targets[m.key], 'g', `m${i}`)),
  );
}

// Seven days ending with the day shown, as bars against the calorie target.
function renderWeek() {
  const svg = $('week');
  const w = 280;
  const h = 110;
  const top = 8;
  const base = 92;
  const days = Array.from({ length: 7 }, (_, i) => addDays(shown, i - 6));
  const values = days.map((d) => totals(dayKey(d)).kcal);
  const max = Math.max(targets.kcal * 1.2, ...values, 1);
  const y = (v) => base - (v / max) * (base - top);
  const slot = w / 7;
  const nodes = [];
  days.forEach((d, i) => {
    const v = values[i];
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', String(i * slot + slot * 0.2));
    r.setAttribute('y', String(y(v)));
    r.setAttribute('width', String(slot * 0.6));
    r.setAttribute('height', String(Math.max(0, base - y(v))));
    r.setAttribute('rx', '3');
    r.setAttribute('class', i === 6 ? 'bar on' : 'bar');
    const title = document.createElementNS(SVG, 'title');
    title.textContent = `${dayLabel(d)}: ${fmt.format(v)} kcal`;
    r.append(title);
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(i * slot + slot / 2));
    t.setAttribute('y', String(h - 4));
    t.textContent = fmtWeekday.format(d);
    nodes.push(r, t);
  });
  const line = document.createElementNS(SVG, 'line');
  line.setAttribute('class', 'goal');
  line.setAttribute('x1', '0');
  line.setAttribute('x2', String(w));
  line.setAttribute('y1', String(y(targets.kcal)));
  line.setAttribute('y2', String(y(targets.kcal)));
  nodes.push(line);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.replaceChildren(...nodes);
  const avg = values.reduce((a, b) => a + b, 0) / 7;
  svg.setAttribute(
    'aria-label',
    `Last seven days: average ${fmt.format(avg)} kcal a day against a target of ${fmt.format(targets.kcal)}`,
  );
}

function render() {
  const isToday = dayKey(shown) === dayKey(today());
  $('day').textContent = dayLabel(shown);
  /** @type {HTMLButtonElement} */ ($('next')).disabled = isToday;
  /** @type {HTMLButtonElement} */ ($('today')).hidden = isToday;
  /** @type {HTMLButtonElement} */ ($('prev')).disabled =
    dayKey(shown) <= dayKey(addDays(today(), -KEEP_DAYS + 1));
  renderMeals();
  renderRecent();
  renderSummary();
  renderWeek();
}

function go(days) {
  const next = days === 0 ? today() : addDays(shown, days);
  if (next > today() || dayKey(next) < dayKey(addDays(today(), -KEEP_DAYS + 1))) return;
  shown = next;
  render();
}

$('prev').addEventListener('click', () => go(-1));
$('next').addEventListener('click', () => go(1));
$('today').addEventListener('click', () => go(0));
$('addBtn').addEventListener('click', addFromForm);
for (const id of ['food', 'kcal', 'p', 'c', 'f'])
  input(id).addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addFromForm();
  });

// After midnight the pane moves on to the new day if it was showing today.
function atMidnight() {
  const now = new Date();
  setTimeout(
    () => {
      if (dayKey(shown) === dayKey(addDays(today(), -1))) shown = today();
      render();
      atMidnight();
    },
    addDays(now, 1).getTime() - now.getTime() + 1000,
  );
}

dash.onProps((props) => {
  targets = targetsOf(props);
  render();
});
mealSel.value = String(mealForNow());
render();
atMidnight();
