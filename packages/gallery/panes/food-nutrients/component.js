// Nutrients of a food from USDA FoodData Central (Foundation and SR Legacy reference foods),
// scaled from FDC's per-100 g values to the grams you choose. Searches run on open and on demand.
const SEARCH = 'https://api.nal.usda.gov/fdc/v1/foods/search';
const HEADERS = { 'X-Api-Key': '{{secrets.FDC_API_KEY}}' };
const $ = (id) => document.getElementById(id);
const q = /** @type {HTMLInputElement} */ ($('q'));
const gramsInput = /** @type {HTMLInputElement} */ ($('grams'));
const pick = /** @type {HTMLSelectElement} */ ($('pick'));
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

const UNITS = { G: 'g', MG: 'mg', UG: 'µg', KCAL: 'kcal', KJ: 'kJ', IU: 'IU' };
// [label, nutrient ids in order of preference, css class: dot colour or sub-row]
/** @type {[string, number[], string][]} */
const ROWS = [
  ['Protein', [1003], 'p'],
  ['Carbohydrate', [1005, 1050], 'c'],
  ['Sugars', [2000, 1063], 'sub'],
  ['Fibre', [1079, 2033], 'sub'],
  ['Fat', [1004, 1085], 'f'],
  ['Saturated fat', [1258], 'sub'],
  ['Sodium', [1093], ''],
  ['Potassium', [1092], ''],
  ['Calcium', [1087], ''],
  ['Iron', [1089], ''],
  ['Vitamin C', [1162], ''],
];
const CORE = new Set(['Protein', 'Carbohydrate', 'Fat']);

let foods = [];
let grams = 100;
let query = '';
let chosenId = 0;

function say(text) {
  msg.textContent = text;
  msg.hidden = text === '';
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// First value per nutrient id, with its unit.
function nutrientsOf(food) {
  const map = new Map();
  for (const n of Array.isArray(food?.foodNutrients) ? food.foodNutrients : []) {
    const id = num(n?.nutrientId);
    const value = num(n?.value);
    if (id === null || value === null || map.has(id)) continue;
    map.set(id, { value, unit: UNITS[String(n.unitName ?? '').toUpperCase()] ?? '' });
  }
  return map;
}

function first(map, ids) {
  for (const id of ids) if (map.has(id)) return map.get(id);
  return null;
}

// Energy in kcal: the label value, then FDC's Atwater figures, then kJ converted.
function kcalOf(map) {
  const k = first(map, [1008, 2047, 2048]);
  if (k) return k.value;
  const kj = map.get(1062);
  return kj ? kj.value / 4.184 : null;
}

function amount(value, unit) {
  const v = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${v.toLocaleString('en-GB')} ${unit}`;
}

function show() {
  const food = foods.find((f) => f.fdcId === chosenId) ?? foods[0];
  const facts = $('facts');
  const bar = $('bar');
  if (!food) {
    $('kcal').textContent = '--';
    $('per').textContent = '';
    bar.hidden = true;
    facts.replaceChildren();
    return;
  }
  const map = nutrientsOf(food);
  const scale = grams / 100;
  const kcal = kcalOf(map);
  $('kcal').textContent = kcal === null ? '--' : `${Math.round(kcal * scale)} kcal`;
  $('per').textContent = `in ${grams} g`;

  const p = first(map, [1003])?.value ?? 0;
  const c = first(map, [1005, 1050])?.value ?? 0;
  const f = first(map, [1004, 1085])?.value ?? 0;
  const total = p * 4 + c * 4 + f * 9;
  bar.hidden = total <= 0;
  if (total > 0) {
    const parts = /** @type {HTMLElement[]} */ ([...bar.children]);
    const shares = [(p * 4) / total, (c * 4) / total, (f * 9) / total];
    parts.forEach((el, i) => (el.style.width = `${(shares[i] * 100).toFixed(1)}%`));
    const pct = shares.map((s) => Math.round(s * 100));
    bar.setAttribute(
      'aria-label',
      `Energy from protein ${pct[0]}%, carbohydrate ${pct[1]}%, fat ${pct[2]}%`,
    );
  }

  const rows = [];
  for (const [label, ids, cls] of ROWS) {
    const n = first(map, ids);
    if (!n && !CORE.has(label)) continue;
    const div = document.createElement('div');
    if (cls === 'sub') div.className = 'sub';
    const dt = document.createElement('dt');
    if (cls && cls !== 'sub') {
      const dot = document.createElement('span');
      dot.className = `dot ${cls}`;
      dt.append(dot);
    }
    dt.append(label);
    const dd = document.createElement('dd');
    dd.textContent = n ? amount(n.value * scale, n.unit) : '–';
    div.append(dt, dd);
    rows.push(div);
  }
  facts.replaceChildren(...rows);
  $('source').textContent =
    `USDA FoodData Central · ${food.dataType ?? 'Food'} · FDC ${food.fdcId}`;
}

function fillPick() {
  pick.replaceChildren(
    ...foods.map((f) => {
      const o = document.createElement('option');
      o.value = String(f.fdcId);
      o.textContent = String(f.description ?? `Food ${f.fdcId}`);
      return o;
    }),
  );
  pick.value = String(chosenId);
  pick.hidden = foods.length === 0;
}

async function search(text, keepId) {
  query = text;
  q.value = text;
  if (text === '') {
    foods = [];
    fillPick();
    show();
    say('Type a food to look up.');
    return;
  }
  say('');
  try {
    const params = `query=${encodeURIComponent(text)}&dataType=Foundation,SR%20Legacy&pageSize=8`;
    const res = await dash.fetch(`${SEARCH}?${params}`, { headers: HEADERS, cache: 3600 });
    if (res.status === 401 || res.status === 403)
      throw new Problem(`FoodData Central answered ${res.status} — check the api.data.gov key.`);
    if (res.status === 429) throw new Problem('FoodData Central answered 429 — too many calls.');
    if (!res.ok) throw new Problem(`FoodData Central answered ${res.status}.`);
    const body = /** @type {any} */ (await res.json());
    foods = (Array.isArray(body?.foods) ? body.foods : []).filter((f) => num(f?.fdcId) !== null);
    chosenId = foods.some((f) => f.fdcId === keepId) ? keepId : (foods[0]?.fdcId ?? 0);
    fillPick();
    show();
    if (foods.length === 0) say(`No reference food matches "${text}".`);
    else save();
  } catch (err) {
    foods = [];
    fillPick();
    show();
    if (err instanceof Problem) say(err.message);
    else if (err?.code) say(`Could not reach FoodData Central (${err.code}).`);
    else {
      say('FoodData Central sent something unexpected.');
      dash.log('food search failed:', String(err));
    }
  }
}

// The last search made in the pane, kept with the setting it started from.
function save() {
  const prop = String(dash.props.food ?? '');
  dash.storage
    .set('last', { query, grams, fdcId: chosenId, prop })
    .catch((err) => dash.log('not saved:', err.code ?? err));
}

function gramsFrom(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.round(n), 2000) : 100;
}

async function fromProps(props) {
  grams = gramsFrom(props.grams);
  gramsInput.value = String(grams);
  await search(
    String(props.food ?? '')
      .trim()
      .slice(0, 80),
    0,
  );
}

onSubmit('search', () => {
  const text = q.value.trim().slice(0, 80);
  // Enter in the grams field leaves the same search: no new call, keep the chosen match.
  if (text === query && foods.length > 0) return show();
  return search(text, 0);
});
gramsInput.addEventListener('change', () => {
  grams = gramsFrom(gramsInput.value);
  gramsInput.value = String(grams);
  show();
  save();
});
pick.addEventListener('change', () => {
  chosenId = Number(pick.value);
  show();
  save();
});
dash.onProps((props) => void fromProps(props));

// Start from the last search made in the pane, unless the setting has changed since.
const last = /** @type {any} */ (await dash.storage.get('last').catch(() => undefined));
const sameProp = last?.prop === String(dash.props.food ?? '');
if (sameProp && typeof last.query === 'string' && last.query !== '') {
  grams = gramsFrom(last.grams);
  gramsInput.value = String(grams);
  await search(last.query.slice(0, 80), num(last.fdcId) ?? 0);
} else await fromProps(dash.props);
