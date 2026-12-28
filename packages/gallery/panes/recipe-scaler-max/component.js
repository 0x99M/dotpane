// A recipe box in dash.storage: scale a recipe to the people you cook for, show amounts as
// written, metric or US (oven temperatures too), and add up "@ price" lines for the cost.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX = 40;
const FRAC = {
  '½': 1 / 2,
  '¼': 1 / 4,
  '¾': 3 / 4,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '⅛': 1 / 8,
  '⅜': 3 / 8,
  '⅝': 5 / 8,
  '⅞': 7 / 8,
};
const F = '[½¼¾⅓⅔⅛⅜⅝⅞]';
const NUM = `(?:\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+(?:[.,]\\d+)?(?:\\s*${F})?|${F})`;
const AMOUNT = new RegExp(`^(${NUM})(?:\\s*(?:-|–|to)\\s*(${NUM}))?\\s*(.*)$`, 'u');
const PRICE = /\s*@\s*(\d+(?:[.,]\d+)?)\s*$/u;
const NICE = [
  { v: 0, s: '' },
  { v: 1 / 8, s: '⅛' },
  { v: 1 / 4, s: '¼' },
  { v: 1 / 3, s: '⅓' },
  { v: 3 / 8, s: '⅜' },
  { v: 1 / 2, s: '½' },
  { v: 5 / 8, s: '⅝' },
  { v: 2 / 3, s: '⅔' },
  { v: 3 / 4, s: '¾' },
  { v: 7 / 8, s: '⅞' },
  { v: 1, s: '' },
];
// Unit words: their kind (v volume in ml, m mass in g), size, and the name shown.
const U = (k, f, n) => ({ k, f, n });
const UNITS = {
  tsp: U('v', 5, 'tsp'),
  teaspoon: U('v', 5, 'tsp'),
  teaspoons: U('v', 5, 'tsp'),
  tbsp: U('v', 15, 'tbsp'),
  tablespoon: U('v', 15, 'tbsp'),
  tablespoons: U('v', 15, 'tbsp'),
  cup: U('v', 240, 'cup'),
  cups: U('v', 240, 'cup'),
  pint: U('v', 473, 'pint'),
  pints: U('v', 473, 'pint'),
  quart: U('v', 946, 'quart'),
  quarts: U('v', 946, 'quart'),
  floz: U('v', 29.57, 'fl oz'),
  ml: U('v', 1, 'ml'),
  cl: U('v', 10, 'cl'),
  dl: U('v', 100, 'dl'),
  l: U('v', 1000, 'l'),
  litre: U('v', 1000, 'l'),
  litres: U('v', 1000, 'l'),
  liter: U('v', 1000, 'l'),
  liters: U('v', 1000, 'l'),
  g: U('m', 1, 'g'),
  gram: U('m', 1, 'g'),
  grams: U('m', 1, 'g'),
  kg: U('m', 1000, 'kg'),
  oz: U('m', 28.35, 'oz'),
  ounce: U('m', 28.35, 'oz'),
  ounces: U('m', 28.35, 'oz'),
  lb: U('m', 453.6, 'lb'),
  lbs: U('m', 453.6, 'lb'),
  pound: U('m', 453.6, 'lb'),
  pounds: U('m', 453.6, 'lb'),
};
const METRIC_NAMES = new Set(['ml', 'cl', 'dl', 'l', 'g', 'kg']);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

function value(s) {
  const t = s.trim();
  let m = /^(\d+)\s+(\d+)\/(\d+)$/u.exec(t);
  if (m) return Number(m[1]) + Number(m[2]) / (Number(m[3]) || 1);
  m = /^(\d+)\/(\d+)$/u.exec(t);
  if (m) return Number(m[1]) / (Number(m[2]) || 1);
  m = new RegExp(`^(\\d+(?:[.,]\\d+)?)\\s*(${F})?$`, 'u').exec(t);
  if (m) return Number(m[1].replace(',', '.')) + (m[2] ? FRAC[m[2]] : 0);
  return FRAC[t] ?? NaN;
}
function nice(n) {
  if (n >= 20) return String(Math.round(n));
  if (n < 1 / 16) return String(Math.round(n * 100) / 100);
  let whole = Math.floor(n);
  let best = NICE[0];
  for (const f of NICE) if (Math.abs(n - whole - f.v) < Math.abs(n - whole - best.v)) best = f;
  if (best.v === 1) {
    whole += 1;
    best = NICE[0];
  }
  return `${whole > 0 ? whole : ''}${best.s}` || '0';
}
function round(n, name) {
  if (name === 'kg' || name === 'l') return String(Math.round(n * 100) / 100);
  if (n < 10) return String(Math.round(n * 10) / 10);
  if (n < 100) return String(Math.round(n));
  if (n < 1000) return String(Math.round(n / 5) * 5);
  return String(Math.round(n / 10) * 10);
}
const fmt = (n, name) => (METRIC_NAMES.has(name) ? round(n, name) : nice(n));
const plural = (name, n) => (['cup', 'pint', 'quart'].includes(name) && n > 1 ? `${name}s` : name);

// The unit to show an amount in, for a mode: the factor from the written unit, and its name.
function target(unit, amount, mode) {
  const base = amount * unit.f;
  if (mode === 'metric' && !METRIC_NAMES.has(unit.n) && unit.n !== 'tsp' && unit.n !== 'tbsp') {
    if (unit.k === 'v')
      return base >= 1000 ? { by: unit.f / 1000, name: 'l' } : { by: unit.f, name: 'ml' };
    return base >= 1000 ? { by: unit.f / 1000, name: 'kg' } : { by: unit.f, name: 'g' };
  }
  if (mode === 'us' && METRIC_NAMES.has(unit.n)) {
    if (unit.k === 'v') {
      if (base >= 60) return { by: unit.f / 240, name: 'cup' };
      if (base >= 15) return { by: unit.f / 15, name: 'tbsp' };
      return { by: unit.f / 5, name: 'tsp' };
    }
    return base >= 454 ? { by: unit.f / 453.6, name: 'lb' } : { by: unit.f / 28.35, name: 'oz' };
  }
  return { by: 1, name: unit.n };
}

function parseLine(line, factor, mode) {
  let t = line.trim();
  const p = PRICE.exec(t);
  const price = p ? Number(p[1].replace(',', '.')) : null;
  if (p) t = t.slice(0, p.index).trim();
  if (t.endsWith(':')) return { kind: 'head', amount: '', text: t.slice(0, -1), price: null };
  const m = AMOUNT.exec(t);
  const a = m ? value(m[1]) : NaN;
  if (!m || !Number.isFinite(a)) return { kind: 'plain', amount: '', text: t, price };
  const b = m[2] ? value(m[2]) : NaN;
  let rest = m[3];
  const w = /^(fl\.?\s*oz|[a-zA-Z]+)\.?(?=\s|$)\s*(.*)$/u.exec(rest);
  const key = w ? w[1].toLowerCase().replace(/[.\s]/gu, '') : '';
  const unit = w && Object.hasOwn(UNITS, key) ? UNITS[key] : null;
  if (!unit) {
    const amount = Number.isFinite(b)
      ? `${nice(a * factor)}–${nice(b * factor)}`
      : nice(a * factor);
    return { kind: 'item', amount, text: rest, price };
  }
  rest = w[2];
  const { by, name } = target(unit, a * factor, mode);
  const lo = a * factor * by;
  const hi = Number.isFinite(b) ? b * factor * by : NaN;
  const num = Number.isFinite(hi) ? `${fmt(lo, name)}–${fmt(hi, name)}` : fmt(lo, name);
  return {
    kind: 'item',
    amount: `${num} ${plural(name, Number.isFinite(hi) ? hi : lo)}`,
    text: rest,
    price,
  };
}

// "Bake at 180°C" becomes 355°F in US mode and the other way round in Metric mode.
function temps(text, mode) {
  if (mode === 'as') return text;
  return text.replace(/(\d{2,3})\s*°\s*([CF])\b/gu, (all, deg, scale) => {
    const n = Number(deg);
    if (mode === 'us' && scale === 'C') return `${Math.round(((n * 9) / 5 + 32) / 5) * 5}°F`;
    if (mode === 'metric' && scale === 'F') return `${Math.round(((n - 32) * 5) / 9 / 5) * 5}°C`;
    return all;
  });
}

async function read(key) {
  try {
    return await dash.storage.get(key);
  } catch (err) {
    dash.log(`could not read ${key}:`, err.code ?? err);
    return undefined;
  }
}
function cleanIndex(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((r) => isObj(r) && Number.isFinite(r.id) && str(r.name, 40).trim() !== '')
    .map((r) => ({
      id: r.id,
      name: str(r.name, 40).trim(),
      serves: Number.isInteger(r.serves) ? Math.min(Math.max(r.serves, 1), 100) : 4,
      to: Number.isInteger(r.to) ? Math.min(Math.max(r.to, 1), 100) : 0,
    }))
    .slice(0, MAX);
}

let currency = String(dash.props.currency ?? 'USD');
let index = cleanIndex(await read('index'));
const bodies = new Map();
for (const r of index) {
  const b = /** @type {any} */ (await read(`r:${r.id}`));
  bodies.set(r.id, {
    text: isObj(b) ? str(b.text, 2000) : '',
    method: isObj(b) ? str(b.method, 1500) : '',
  });
}
const savedUnits = await read('units');
let units = savedUnits === 'metric' || savedUnits === 'us' ? savedUnits : 'as';
let current = index[0]?.id ?? 0;
let editing = index.length === 0;
const timers = {};

function save(key, value) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => {
    const done = value === undefined ? dash.storage.remove(key) : dash.storage.set(key, value);
    done.catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function money(n) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}
/** @returns {any} */
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function renderList() {
  const q = String($('q').value).trim().toLowerCase();
  const shown = index.filter((r) => r.name.toLowerCase().includes(q));
  const items = shown.map((r) => {
    const li = el('li');
    const b = el('button');
    b.type = 'button';
    b.setAttribute('aria-current', String(r.id === current && !editing));
    b.append(el('b', '', r.name), el('small', '', `Serves ${r.serves}`));
    b.addEventListener('click', () => {
      current = r.id;
      editing = false;
      render();
    });
    li.append(b);
    return li;
  });
  if (items.length === 0)
    items.push(el('li', 'note', index.length === 0 ? 'No recipes yet.' : 'No recipe matches.'));
  $('list').replaceChildren(...items);
}

function renderView() {
  const r = index.find((x) => x.id === current);
  if (!r) return;
  const body = bodies.get(r.id) ?? { text: '', method: '' };
  const to = r.to || r.serves;
  const factor = to / r.serves;
  $('title').textContent = r.name;
  $('base').textContent = `Serves ${r.serves}, cooking for`;
  $('to').textContent = String(to);
  $('factor').textContent = `×${Math.round(factor * 100) / 100}`;
  const lines = body.text.split('\n').filter((l) => l.trim() !== '');
  const parsed = lines.map((l) => parseLine(l, factor, units));
  $('ingr').replaceChildren(
    ...parsed.map((p) => {
      const li = el('li', p.kind === 'item' ? '' : p.kind);
      if (p.kind === 'head') li.textContent = p.text;
      else if (p.kind === 'plain') {
        li.textContent = p.text;
        if (p.price !== null) li.title = `${money(p.price * factor)}`;
      } else
        li.append(
          el('span', 'amt', p.amount),
          el('span', '', p.text),
          el('span', 'price', p.price === null ? '' : money(p.price * factor)),
        );
      return li;
    }),
  );
  const priced = parsed.filter((p) => p.price !== null);
  const total = priced.reduce((s, p) => s + p.price * factor, 0);
  const missing = parsed.filter((p) => p.kind === 'item' && p.price === null).length;
  const cost = $('cost');
  if (priced.length === 0)
    cost.textContent = 'Add @ and a price to ingredient lines to see the cost.';
  else {
    cost.replaceChildren(
      el('b', '', `${money(total / to)} a serving`),
      `${money(total)} for ${to}${missing > 0 ? ` · ${missing} line${missing === 1 ? '' : 's'} without a price` : ''}`,
    );
  }
  $('notes').textContent = temps(body.method, units);
}

function renderForm() {
  const r = index.find((x) => x.id === current);
  $('del').hidden = !r;
  $('cancel').hidden = !r;
}

function fill() {
  const r = index.find((x) => x.id === current);
  const body = r ? bodies.get(r.id) : undefined;
  $('name').value = r?.name ?? '';
  $('serves').value = String(r?.serves ?? 4);
  $('text').value = body?.text ?? '';
  $('method').value = body?.method ?? '';
}

function render() {
  if (current && !index.some((r) => r.id === current)) current = index[0]?.id ?? 0;
  if (!current) editing = true;
  for (const b of document.querySelectorAll('.units button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-units') === units));
  renderList();
  $('view').hidden = editing;
  $('form').hidden = !editing;
  if (editing) renderForm();
  else renderView();
}

function setTo(delta) {
  const r = index.find((x) => x.id === current);
  if (!r) return;
  r.to = Math.min(100, Math.max(1, (r.to || r.serves) + delta));
  save('index', index);
  renderView();
}

$('less').addEventListener('click', () => setTo(-1));
$('more').addEventListener('click', () => setTo(1));
$('q').addEventListener('input', renderList);
for (const b of document.querySelectorAll('.units button'))
  b.addEventListener('click', () => {
    const u = b.getAttribute('data-units');
    units = u === 'metric' || u === 'us' ? u : 'as';
    save('units', units);
    render();
  });
$('new').addEventListener('click', () => {
  if (index.length >= MAX) {
    $('q').value = '';
    $('q').placeholder = `Up to ${MAX} recipes`;
    return;
  }
  current = 0;
  editing = true;
  fill();
  render();
  $('name').focus();
});
$('edit').addEventListener('click', () => {
  editing = true;
  fill();
  render();
  $('name').focus();
});
$('cancel').addEventListener('click', () => {
  editing = false;
  render();
});
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str(String($('name').value), 40).trim();
  const serves = Math.round(Number($('serves').value));
  if (name === '' || !(serves >= 1 && serves <= 100)) return;
  const body = {
    text: str(String($('text').value), 2000),
    method: str(String($('method').value), 1500),
  };
  let r = index.find((x) => x.id === current);
  if (r) Object.assign(r, { name, serves, to: r.serves === serves ? r.to : 0 });
  else if (index.length < MAX) {
    r = { id: Math.max(0, ...index.map((x) => x.id)) + 1, name, serves, to: 0 };
    index.push(r);
    current = r.id;
  } else return;
  index.sort((a, b) => a.name.localeCompare(b.name));
  bodies.set(r.id, body);
  save('index', index);
  save(`r:${r.id}`, body);
  editing = false;
  render();
  $('edit').focus();
});
$('del').addEventListener('click', () => {
  const b = $('del');
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Sure?';
    setTimeout(() => {
      b.dataset.armed = '';
      b.textContent = 'Delete';
    }, 3000);
    return;
  }
  b.dataset.armed = '';
  b.textContent = 'Delete';
  const gone = current;
  index = index.filter((x) => x.id !== gone);
  bodies.delete(gone);
  save('index', index);
  save(`r:${gone}`, undefined);
  current = index[0]?.id ?? 0;
  editing = current === 0;
  fill();
  render();
});

dash.onProps((props) => {
  currency = String(props.currency ?? 'USD');
  render();
});
fill();
render();
