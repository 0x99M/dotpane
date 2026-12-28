// Compares up to four foods from USDA FoodData Central nutrient by nutrient, and keeps a food
// diary in dash.storage with today's totals against an energy target and a 7-day chart.
const SEARCH = 'https://api.nal.usda.gov/fdc/v1/foods/search';
const HEADERS = { 'X-Api-Key': '{{secrets.FDC_API_KEY}}' };
const SVG = 'http://www.w3.org/2000/svg';
const KEEP_DAYS = 30;
const MAX_COLS = 4;
const $ = (id) => document.getElementById(id);
const gramsInput = /** @type {HTMLInputElement} */ ($('grams'));
const matches = /** @type {HTMLSelectElement} */ ($('matches'));
const entryG = /** @type {HTMLInputElement} */ ($('entryG'));
const msg = $('msg');

// The frame sandbox blocks form submission, so a button click or Enter in a field acts instead.
function onSubmit(id, fn) {
  const box = $(id);
  box.querySelector('.go')?.addEventListener('click', () => void fn());
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      void fn();
    }
  });
}

class Problem extends Error {}

// key, label, unit, FDC nutrient ids in order of preference
/** @type {[string, string, string, number[]][]} */
const NUTRIENTS = [
  ['kcal', 'Energy', 'kcal', [1008, 2047, 2048]],
  ['p', 'Protein', 'g', [1003]],
  ['c', 'Carbohydrate', 'g', [1005, 1050]],
  ['s', 'Sugars', 'g', [2000, 1063]],
  ['fi', 'Fibre', 'g', [1079, 2033]],
  ['f', 'Fat', 'g', [1004, 1085]],
  ['sf', 'Saturated fat', 'g', [1258]],
  ['na', 'Sodium', 'mg', [1093]],
  ['k', 'Potassium', 'mg', [1092]],
  ['ca', 'Calcium', 'mg', [1087]],
  ['fe', 'Iron', 'mg', [1089]],
  ['vc', 'Vitamin C', 'mg', [1162]],
];
const TOTALS = ['p', 'c', 'f', 'fi', 's', 'na'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const fmtDay = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow' });

function say(text) {
  msg.textContent = text;
  msg.hidden = text === '';
}

function fail(err, what) {
  if (err instanceof Problem) say(err.message);
  else if (err?.code) say(`Could not reach FoodData Central (${err.code}).`);
  else {
    say('FoodData Central sent something unexpected.');
    dash.log(`${what} failed:`, String(err));
  }
}

function amount(value, unit) {
  const v = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${v.toLocaleString('en-GB')} ${unit}`;
}

// Nutrients per 100 g as { kcal, p, c, … }, null where FDC has no value.
function per100(food) {
  const map = new Map();
  for (const n of Array.isArray(food?.foodNutrients) ? food.foodNutrients : []) {
    const id = num(n?.nutrientId);
    const value = num(n?.value);
    if (id !== null && value !== null && !map.has(id)) map.set(id, value);
  }
  const out = {};
  for (const [key, , , ids] of NUTRIENTS) {
    const id = ids.find((i) => map.has(i));
    out[key] = id === undefined ? null : map.get(id);
  }
  if (out.kcal === null && map.has(1062)) out.kcal = map.get(1062) / 4.184;
  return out;
}

async function search(text, size) {
  const params = `query=${encodeURIComponent(text)}&dataType=Foundation,SR%20Legacy&pageSize=${size}`;
  const res = await dash.fetch(`${SEARCH}?${params}`, { headers: HEADERS, cache: 3600 });
  if (res.status === 401 || res.status === 403)
    throw new Problem(`FoodData Central answered ${res.status} — check the api.data.gov key.`);
  if (res.status === 429) throw new Problem('FoodData Central answered 429 — too many calls.');
  if (!res.ok) throw new Problem(`FoodData Central answered ${res.status}.`);
  const body = /** @type {any} */ (await res.json());
  return (Array.isArray(body?.foods) ? body.foods : [])
    .filter((f) => num(f?.fdcId) !== null)
    .map((f) => ({ id: f.fdcId, name: String(f.description ?? `Food ${f.fdcId}`), n: per100(f) }));
}

// ---- Compare -------------------------------------------------------------------------------

let grams = 100;
/** @type {{ query: string, id: number, found: any[] }[]} */
let cols = [];
let colsProp = '';
let propGrams = 100;

function gramsFrom(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.round(n), 2000) : 100;
}

function saveCols() {
  const value = { prop: colsProp, grams, cols: cols.map((c) => ({ query: c.query, id: c.id })) };
  dash.storage.set('compare', value).catch((err) => dash.log('not saved:', err.code ?? err));
}

async function fillCol(col) {
  col.found = await search(col.query, 5);
  if (!col.found.some((f) => f.id === col.id)) col.id = col.found[0]?.id ?? 0;
}

function renderTable() {
  const table = $('table');
  const head = document.createElement('tr');
  const corner = document.createElement('th');
  corner.textContent = `Per ${grams} g`;
  head.append(corner);
  cols.forEach((col, i) => {
    const th = document.createElement('th');
    const box = document.createElement('div');
    box.className = 'head';
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', `Match for ${col.query}`);
    for (const f of col.found) {
      const o = document.createElement('option');
      o.value = String(f.id);
      o.textContent = f.name;
      sel.append(o);
    }
    if (col.found.length === 0) {
      const o = document.createElement('option');
      o.textContent = `${col.query}: no match`;
      sel.append(o);
    }
    sel.value = String(col.id);
    sel.addEventListener('change', () => {
      col.id = Number(sel.value);
      saveCols();
      renderTable();
    });
    const x = document.createElement('button');
    x.type = 'button';
    x.textContent = '×';
    x.setAttribute('aria-label', `Remove ${col.query}`);
    x.addEventListener('click', () => {
      cols.splice(i, 1);
      saveCols();
      renderTable();
    });
    box.append(sel, x);
    th.append(box);
    head.append(th);
  });
  const thead = document.createElement('thead');
  thead.append(head);

  const chosen = cols.map((c) => c.found.find((f) => f.id === c.id)?.n ?? null);
  const body = document.createElement('tbody');
  for (const [key, label, unit] of NUTRIENTS) {
    const values = chosen.map((n) => (n && n[key] !== null ? (n[key] * grams) / 100 : null));
    const max = Math.max(0, ...values.filter((v) => v !== null));
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = label;
    tr.append(th);
    for (const v of values) {
      const td = document.createElement('td');
      const cell = document.createElement('span');
      cell.className = 'cell';
      if (v === null) cell.textContent = '–';
      else {
        cell.textContent = key === 'kcal' ? `${Math.round(v)} kcal` : amount(v, unit);
        const bar = document.createElement('i');
        bar.style.width = `${max > 0 ? Math.round((v / max) * 100) : 0}%`;
        cell.append(bar);
        if (max > 0 && v === max && values.length > 1) cell.classList.add('top');
      }
      td.append(cell);
      tr.append(td);
    }
    body.append(tr);
  }
  table.replaceChildren(thead, body);
  /** @type {HTMLInputElement} */ ($('colQ')).disabled = cols.length >= MAX_COLS;
}

function propFoods(props) {
  const raw = Array.isArray(props.foods) ? props.foods : [];
  return raw
    .map((s) => String(s).trim().slice(0, 80))
    .filter((s) => s !== '')
    .slice(0, MAX_COLS);
}

async function loadCompare(props, saved) {
  const foods = propFoods(props);
  colsProp = JSON.stringify(foods);
  propGrams = gramsFrom(props.grams);
  grams = propGrams;
  if (saved && saved.prop === colsProp && Array.isArray(saved.cols)) {
    grams = gramsFrom(saved.grams);
    cols = saved.cols
      .filter((c) => typeof c?.query === 'string' && c.query !== '')
      .slice(0, MAX_COLS)
      .map((c) => ({ query: c.query.slice(0, 80), id: num(c.id) ?? 0, found: [] }));
  } else cols = foods.map((query) => ({ query, id: 0, found: [] }));
  gramsInput.value = String(grams);
  try {
    await Promise.all(cols.map(fillCol));
    say(cols.length === 0 ? 'Add foods to compare in the settings or below.' : '');
  } catch (err) {
    fail(err, 'compare');
  }
  renderTable();
}

// ---- Today ---------------------------------------------------------------------------------

/** @type {Record<string, { name: string, g: number, n: Record<string, number | null> }[]>} */
let diary = {};
let found = [];
let target = 2000;

function cleanDiary(value) {
  /** @type {Record<string, any[]>} */
  const out = {};
  if (!value || typeof value !== 'object') return out;
  for (const [day, list] of Object.entries(value)) {
    if (!DATE.test(day) || !Array.isArray(list)) continue;
    out[day] = list
      .filter((e) => typeof e?.name === 'string' && num(e.g) !== null && e.n)
      .map((e) => ({
        name: e.name.slice(0, 120),
        g: e.g,
        n: Object.fromEntries(NUTRIENTS.map(([k]) => [k, num(e.n[k])])),
      }));
  }
  return out;
}

function saveDiary() {
  const oldest = dayKey(addDays(new Date(), -KEEP_DAYS));
  diary = Object.fromEntries(Object.entries(diary).filter(([d, l]) => d >= oldest && l.length));
  dash.storage.set('diary', diary).catch((err) => dash.log('not saved:', err.code ?? err));
}

function sumOf(list, key) {
  return list.reduce((a, e) => a + ((e.n[key] ?? 0) * e.g) / 100, 0);
}

function stat(label, value) {
  const div = document.createElement('div');
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = label;
  dd.textContent = value;
  div.append(dt, dd);
  return div;
}

function renderWeek() {
  const svg = $('week');
  const w = 280;
  const h = 90;
  const now = new Date();
  const days = Array.from({ length: 7 }, (_, i) => addDays(now, i - 6));
  const kcal = days.map((d) => sumOf(diary[dayKey(d)] ?? [], 'kcal'));
  const top = Math.max(target * 1.2, ...kcal);
  const y = (v) => 76 - (v / top) * 70;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const nodes = [];
  days.forEach((d, i) => {
    const x = 6 + i * 39;
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', String(x));
    r.setAttribute('y', String(y(kcal[i])));
    r.setAttribute('width', '30');
    r.setAttribute('height', String(Math.max(0, 76 - y(kcal[i]))));
    r.setAttribute('class', i === 6 ? 'b now' : 'b');
    const title = document.createElementNS(SVG, 'title');
    title.textContent = `${dayKey(d)}: ${Math.round(kcal[i])} kcal`;
    r.append(title);
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(x + 15));
    t.setAttribute('y', '88');
    t.setAttribute('text-anchor', 'middle');
    t.textContent = fmtDay.format(d);
    nodes.push(r, t);
  });
  const line = document.createElementNS(SVG, 'line');
  line.setAttribute('x1', '0');
  line.setAttribute('x2', String(w));
  line.setAttribute('y1', String(y(target)));
  line.setAttribute('y2', String(y(target)));
  line.setAttribute('class', 'goal');
  nodes.push(line);
  svg.replaceChildren(...nodes);
  const avg = Math.round(kcal.reduce((a, b) => a + b, 0) / 7);
  svg.setAttribute('aria-label', `Energy over the last 7 days, ${avg} kcal a day on average`);
}

function renderToday() {
  const list = diary[dayKey(new Date())] ?? [];
  $('entries').replaceChildren(
    ...list.map((e, i) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = `${e.name} · ${e.g} g`;
      name.title = name.textContent;
      const kcal = document.createElement('span');
      kcal.className = 'kcal';
      kcal.textContent = `${Math.round(((e.n.kcal ?? 0) * e.g) / 100)} kcal`;
      const x = document.createElement('button');
      x.type = 'button';
      x.textContent = '×';
      x.setAttribute('aria-label', `Remove ${e.name}`);
      x.addEventListener('click', () => {
        list.splice(i, 1);
        diary[dayKey(new Date())] = list;
        saveDiary();
        renderToday();
      });
      li.append(name, kcal, x);
      return li;
    }),
  );
  $('none').hidden = list.length > 0;
  const kcal = Math.round(sumOf(list, 'kcal'));
  $('kcalToday').textContent = `${kcal.toLocaleString('en-GB')} kcal`;
  const left = target - kcal;
  $('kcalLeft').textContent =
    left >= 0 ? `${left.toLocaleString('en-GB')} left of ${target}` : `${-left} over ${target}`;
  const bar = $('kcalBar');
  bar.style.width = `${Math.min(100, (kcal / target) * 100).toFixed(1)}%`;
  bar.classList.toggle('over', left < 0);
  $('totals').replaceChildren(
    ...TOTALS.map((key) => {
      const [, label, unit] = NUTRIENTS.find((n) => n[0] === key);
      return stat(label, amount(sumOf(list, key), unit));
    }),
  );
  renderWeek();
}

// ---- Wiring --------------------------------------------------------------------------------

function showTab(name) {
  const compare = name === 'compare';
  $('compare').hidden = !compare;
  $('today').hidden = compare;
  $('tabCompare').setAttribute('aria-pressed', String(compare));
  $('tabToday').setAttribute('aria-pressed', String(!compare));
  gramsInput.parentElement.hidden = !compare;
}

$('tabCompare').addEventListener('click', () => showTab('compare'));
$('tabToday').addEventListener('click', () => showTab('today'));

gramsInput.addEventListener('change', () => {
  grams = gramsFrom(gramsInput.value);
  gramsInput.value = String(grams);
  saveCols();
  renderTable();
});

onSubmit('addCol', async () => {
  const input = /** @type {HTMLInputElement} */ ($('colQ'));
  const query = input.value.trim().slice(0, 80);
  if (query === '' || cols.length >= MAX_COLS) return;
  const col = { query, id: 0, found: [] };
  try {
    await fillCol(col);
    if (col.found.length === 0) return say(`No reference food matches "${query}".`);
    cols.push(col);
    input.value = '';
    say('');
    saveCols();
    renderTable();
  } catch (err) {
    fail(err, 'add');
  }
});

onSubmit('find', async () => {
  const query = /** @type {HTMLInputElement} */ ($('findQ')).value.trim().slice(0, 80);
  if (query === '') return;
  try {
    found = await search(query, 8);
    matches.replaceChildren(
      ...found.map((f) => {
        const o = document.createElement('option');
        o.value = String(f.id);
        o.textContent = f.name;
        return o;
      }),
    );
    $('addEntry').hidden = found.length === 0;
    say(found.length === 0 ? `No reference food matches "${query}".` : '');
  } catch (err) {
    fail(err, 'find');
  }
});

onSubmit('addEntry', () => {
  const food = found.find((f) => String(f.id) === matches.value);
  if (!food) return;
  const g = gramsFrom(entryG.value);
  const key = dayKey(new Date());
  diary[key] = [...(diary[key] ?? []), { name: food.name, g, n: food.n }].slice(-40);
  saveDiary();
  renderToday();
});

let savedCompare;
try {
  diary = cleanDiary(await dash.storage.get('diary'));
  savedCompare = await dash.storage.get('compare');
} catch (err) {
  dash.log('could not read storage:', err.code ?? err);
}

function targetFrom(props) {
  const n = Number(props.kcalTarget);
  return Number.isFinite(n) && n >= 500 ? Math.min(Math.round(n), 10000) : 2000;
}

dash.onProps((props) => {
  target = targetFrom(props);
  renderToday();
  // New foods in the settings start the comparison again; a new amount only rescales it.
  if (JSON.stringify(propFoods(props)) !== colsProp) void loadCompare(props, null);
  else if (gramsFrom(props.grams) !== propGrams) {
    propGrams = gramsFrom(props.grams);
    grams = propGrams;
    gramsInput.value = String(grams);
    saveCols();
    renderTable();
  }
});

target = targetFrom(dash.props);
renderToday();
await loadCompare(dash.props, savedCompare);
