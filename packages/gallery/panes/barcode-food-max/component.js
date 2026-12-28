// Packaged foods side by side, by barcode, from USDA FoodData Central's branded foods: nutrients
// per 100 g or per serving, and each product's ingredients with your watch words marked.
// Products are kept in dash.storage for 30 days, so a reopened pane makes no calls.
const SEARCH = 'https://api.nal.usda.gov/fdc/v1/foods/search';
const HEADERS = { 'X-Api-Key': '{{secrets.FDC_API_KEY}}' };
const MAX = 6;
const STALE_MS = 30 * 86_400_000;
const $ = (id) => document.getElementById(id);
const codeInput = /** @type {HTMLInputElement} */ ($('code'));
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

// key, label, FDC nutrient id, unit
/** @type {[string, string, number, string][]} */
const ROWS = [
  ['kcal', 'Energy', 1008, 'kcal'],
  ['f', 'Fat', 1004, 'g'],
  ['sf', 'Saturated fat', 1258, 'g'],
  ['c', 'Carbohydrate', 1005, 'g'],
  ['s', 'Sugars', 2000, 'g'],
  ['as', 'Added sugars', 1235, 'g'],
  ['fi', 'Fibre', 1079, 'g'],
  ['p', 'Protein', 1003, 'g'],
  ['na', 'Sodium', 1093, 'mg'],
];

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const core = (code) => String(code ?? '').replace(/^0+/, '');
const digits = (v) => String(v ?? '').replace(/\D/g, '');

function say(text) {
  msg.textContent = text;
  msg.hidden = text === '';
}

function tidy(text) {
  const s = String(text ?? '').trim();
  if (s === '' || s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());
}

function amount(value, unit) {
  const v = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${v.toLocaleString('en-GB')} ${unit}`;
}

// FDC keeps GTIN/UPC codes with 12, 13 or 14 digits, so ask for every padded form.
function variants(code) {
  const c = core(code);
  const out = new Set([c]);
  for (const len of [8, 12, 13, 14]) if (len >= c.length) out.add(c.padStart(len, '0'));
  return [...out];
}

// The few fields the pane uses, small enough to keep many products in storage.
function compact(food) {
  const map = new Map();
  for (const n of Array.isArray(food.foodNutrients) ? food.foodNutrients : []) {
    const id = num(n?.nutrientId);
    const value = num(n?.value);
    if (id !== null && value !== null && !map.has(id)) map.set(id, value);
  }
  const unit = String(food.servingSizeUnit ?? '').toLowerCase();
  return {
    gtin: String(food.gtinUpc ?? ''),
    name: tidy(food.description) || 'Unnamed product',
    brand: tidy(food.brandName || food.brandOwner),
    pkg: String(food.packageWeight ?? '').trim(),
    cat: String(food.foodCategory ?? '').trim(),
    size: num(food.servingSize),
    base: unit === 'ml' || unit === 'mlt' ? 'ml' : 'g',
    household: tidy(food.householdServingFullText),
    ing: String(food.ingredients ?? '')
      .trim()
      .slice(0, 2000),
    n: Object.fromEntries(ROWS.map(([key, , id]) => [key, map.has(id) ? map.get(id) : null])),
    date: String(food.publishedDate ?? ''),
  };
}

// One search for every code that is not in storage yet.
async function fetchMany(codes) {
  const terms = codes.flatMap(variants).map((v) => `gtinUpc:${v}`);
  const size = Math.min(50, codes.length * 3);
  const params = `query=${encodeURIComponent(terms.join(' OR '))}&dataType=Branded&pageSize=${size}`;
  const res = await dash.fetch(`${SEARCH}?${params}`, { headers: HEADERS, cache: 3600 });
  if (res.status === 401 || res.status === 403)
    throw new Problem(`FoodData Central answered ${res.status} — check the api.data.gov key.`);
  if (res.status === 429) throw new Problem('FoodData Central answered 429 — too many calls.');
  if (!res.ok) throw new Problem(`FoodData Central answered ${res.status}.`);
  const body = /** @type {any} */ (await res.json());
  const found = new Map();
  for (const f of Array.isArray(body?.foods) ? body.foods : []) {
    const key = core(f?.gtinUpc);
    if (!codes.some((c) => core(c) === key)) continue;
    const p = compact(f);
    if (!found.has(key) || found.get(key).date < p.date) found.set(key, p);
  }
  return found;
}

/** @type {Record<string, { at: number, p: any }>} */
let products = {};
/** @type {string[]} */
let codes = [];
let listProp = '';
let basis = '100';
let chosen = '';
let watch = [];

function saveAll() {
  dash.storage
    .set('state', { prop: listProp, codes, basis, chosen })
    .catch((err) => dash.log('not saved:', err.code ?? err));
  // Keep only the products in the list, and at most 24 of them.
  const keep = Object.entries(products)
    .filter(([k]) => codes.some((c) => core(c) === k))
    .slice(-24);
  products = Object.fromEntries(keep);
  dash.storage.set('products', products).catch((err) => dash.log('not saved:', err.code ?? err));
}

async function ensure(list) {
  const now = Date.now();
  const missing = list.filter((c) => {
    const hit = products[core(c)];
    return !hit || !(now - hit.at < STALE_MS);
  });
  if (missing.length === 0) return [];
  const found = await fetchMany(missing);
  for (const [key, p] of found) products[key] = { at: now, p };
  return missing.filter((c) => !found.has(core(c)));
}

function factor(p) {
  if (basis !== 'serving') return 1;
  return p.size !== null && p.size > 0 ? p.size / 100 : null;
}

// Words from the watch list found in the ingredients, in list order.
function watched(p) {
  const text = p.ing.toLowerCase();
  return watch.filter((w) => text.includes(w));
}

function renderTable() {
  const shown = codes.map((c) => products[core(c)]?.p).filter(Boolean);
  const table = $('table');
  const head = document.createElement('tr');
  const corner = document.createElement('th');
  corner.textContent = basis === 'serving' ? 'Per serving' : 'Per 100 g/ml';
  head.append(corner);
  for (const p of shown) {
    const key = core(p.gtin);
    const th = document.createElement('th');
    th.scope = 'col';
    const box = document.createElement('div');
    box.className = 'prod';
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'pick';
    pick.setAttribute('aria-pressed', String(key === chosen));
    pick.title = `${p.name}${p.brand ? ` · ${p.brand}` : ''}`;
    const b = document.createElement('b');
    b.textContent = p.name;
    const small = document.createElement('small');
    small.textContent = p.brand || p.gtin;
    pick.append(b, small);
    pick.addEventListener('click', () => {
      chosen = key;
      saveAll();
      render();
    });
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'x';
    x.textContent = '×';
    x.setAttribute('aria-label', `Remove ${p.name}`);
    x.addEventListener('click', () => {
      codes = codes.filter((c) => core(c) !== key);
      saveAll();
      render();
    });
    box.append(pick, x);
    th.append(box);
    head.append(th);
  }
  const thead = document.createElement('thead');
  thead.append(head);
  const body = document.createElement('tbody');
  for (const [key, label, , unit] of ROWS) {
    const values = shown.map((p) => {
      const k = factor(p);
      return p.n[key] === null || k === null ? null : p.n[key] * k;
    });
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
  if (basis === 'serving') {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = 'Serving';
    tr.append(th);
    for (const p of shown) {
      const td = document.createElement('td');
      td.textContent = p.size === null ? '–' : `${Math.round(p.size)} ${p.base}`;
      tr.append(td);
    }
    body.append(tr);
  }
  if (watch.length > 0) {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = 'Watch words';
    tr.append(th);
    for (const p of shown) {
      const td = document.createElement('td');
      td.className = 'words';
      const found = watched(p);
      td.textContent = p.ing === '' ? '–' : found.length === 0 ? 'none' : found.join(', ');
      td.title = td.textContent;
      tr.append(td);
    }
    body.append(tr);
  }
  table.replaceChildren(thead, body);
  return shown;
}

// The chosen product's ingredients, with every watch word marked.
function renderDetail(shown) {
  const p = shown.find((s) => core(s.gtin) === chosen) ?? shown[0];
  $('detail').hidden = !p;
  if (!p) return;
  chosen = core(p.gtin);
  $('dName').textContent = p.name;
  const serving =
    p.size === null ? '' : `serving ${p.household || `${Math.round(p.size)} ${p.base}`}`;
  $('dMeta').textContent = [p.brand, p.pkg, serving, p.cat, `GTIN ${p.gtin}`]
    .filter(Boolean)
    .join(' · ');
  const out = $('dIng');
  if (p.ing === '') {
    out.textContent = 'No ingredients listed.';
    return;
  }
  const text = p.ing.charAt(0) + p.ing.slice(1).toLowerCase();
  const words = watch.filter((w) => w !== '').sort((a, b) => b.length - a.length);
  const nodes = [];
  let i = 0;
  const lower = text.toLowerCase();
  while (i < text.length) {
    let at = -1;
    let word = '';
    for (const w of words) {
      const j = lower.indexOf(w, i);
      if (j !== -1 && (at === -1 || j < at)) {
        at = j;
        word = w;
      }
    }
    if (at === -1) {
      nodes.push(text.slice(i));
      break;
    }
    if (at > i) nodes.push(text.slice(i, at));
    const mark = document.createElement('mark');
    mark.textContent = text.slice(at, at + word.length);
    nodes.push(mark);
    i = at + word.length;
  }
  out.replaceChildren(...nodes);
}

function render() {
  for (const b of document.querySelectorAll('[data-basis]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-basis') === basis));
  const shown = renderTable();
  renderDetail(shown);
  /** @type {HTMLButtonElement} */ ($('add').querySelector('button')).disabled =
    codes.length >= MAX;
  if (msg.hidden && shown.length === 0) say('Add a barcode above or in the settings.');
  else if (msg.hidden && shown.length === 1) say('Add another barcode above to compare.');
}

function propCodes(props) {
  const raw = Array.isArray(props.barcodes) ? props.barcodes : [];
  const out = [];
  for (const item of raw) {
    const c = digits(item);
    if (c.length >= 8 && c.length <= 14 && !out.some((o) => core(o) === core(c))) out.push(c);
  }
  return out.slice(0, MAX);
}

function watchFrom(props) {
  const raw = Array.isArray(props.watch) ? props.watch : [];
  return [...new Set(raw.map((w) => String(w).trim().toLowerCase().slice(0, 40)))]
    .filter((w) => w !== '')
    .slice(0, 12);
}

async function load(props, state) {
  watch = watchFrom(props);
  const fromProps = propCodes(props);
  listProp = JSON.stringify(fromProps);
  if (state && state.prop === listProp && Array.isArray(state.codes)) {
    codes = state.codes.map(digits).filter((c) => c.length >= 8 && c.length <= 14);
    codes = codes.slice(0, MAX);
    basis = state.basis === 'serving' ? 'serving' : '100';
    chosen = typeof state.chosen === 'string' ? state.chosen : '';
  } else codes = fromProps;
  say('');
  try {
    const lost = await ensure(codes);
    if (lost.length > 0) {
      codes = codes.filter((c) => !lost.includes(c));
      say(`Not in FoodData Central's branded foods: ${lost.join(', ')}.`);
    }
    saveAll();
  } catch (err) {
    if (err instanceof Problem) say(err.message);
    else if (err?.code) say(`Could not reach FoodData Central (${err.code}).`);
    else {
      say('FoodData Central sent something unexpected.');
      dash.log('barcode compare failed:', String(err));
    }
  }
  render();
}

onSubmit('add', async () => {
  const code = digits(codeInput.value);
  if (code.length < 8 || code.length > 14) return say('Type the 8 to 14 digits under the barcode.');
  if (codes.some((c) => core(c) === core(code))) return say('That product is already here.');
  if (codes.length >= MAX) return say(`Up to ${MAX} products at a time.`);
  try {
    const lost = await ensure([code]);
    if (lost.length > 0)
      return say(
        `No branded food has the code ${code}. FoodData Central mostly lists US products.`,
      );
    codes.push(code);
    chosen = core(code);
    codeInput.value = '';
    say('');
    saveAll();
    render();
  } catch (err) {
    if (err instanceof Problem) say(err.message);
    else say(`Could not reach FoodData Central (${err?.code ?? 'error'}).`);
  }
});

for (const b of document.querySelectorAll('[data-basis]'))
  b.addEventListener('click', () => {
    basis = b.getAttribute('data-basis') === 'serving' ? 'serving' : '100';
    saveAll();
    render();
  });

dash.onProps((props) => {
  // A new watch list only redraws; a new list of barcodes starts the comparison again.
  if (JSON.stringify(propCodes(props)) === listProp) {
    watch = watchFrom(props);
    render();
  } else void load(props, null);
});

let state;
try {
  const saved = /** @type {any} */ (await dash.storage.get('products'));
  if (saved && typeof saved === 'object')
    for (const [k, v] of Object.entries(saved))
      if (num(v?.at) !== null && v.p && typeof v.p.gtin === 'string') products[k] = v;
  state = await dash.storage.get('state');
} catch (err) {
  dash.log('could not read storage:', err.code ?? err);
}
await load(dash.props, state);
