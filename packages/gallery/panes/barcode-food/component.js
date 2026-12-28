// A packaged food by barcode from USDA FoodData Central's branded foods: nutrition per serving
// and per 100 g, and the ingredients. One search per lookup, with the code's zero-padded forms.
const SEARCH = 'https://api.nal.usda.gov/fdc/v1/foods/search';
const HEADERS = { 'X-Api-Key': '{{secrets.FDC_API_KEY}}' };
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

// label, FDC nutrient id, unit, sub-row
const ROWS = [
  ['Fat', 1004, 'g', false],
  ['Saturated fat', 1258, 'g', true],
  ['Trans fat', 1257, 'g', true],
  ['Carbohydrate', 1005, 'g', false],
  ['Sugars', 2000, 'g', true],
  ['Added sugars', 1235, 'g', true],
  ['Fibre', 1079, 'g', true],
  ['Protein', 1003, 'g', false],
  ['Sodium', 1093, 'mg', false],
];

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function say(text) {
  msg.textContent = text;
  msg.hidden = text === '';
}

// Branded names often come in capitals; show them in title case.
function tidy(text) {
  const s = String(text ?? '').trim();
  if (s === '' || s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());
}

// FDC keeps GTIN/UPC codes with 12, 13 or 14 digits, so ask for every padded form at once.
function variants(code) {
  const core = code.replace(/^0+/, '');
  const out = new Set([core]);
  for (const len of [8, 12, 13, 14]) if (len >= core.length) out.add(core.padStart(len, '0'));
  return [...out];
}

function amount(value, unit) {
  if (value === null) return '–';
  const v = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${v.toLocaleString('en-GB')} ${unit}`;
}

async function find(code) {
  const query = variants(code)
    .map((v) => `gtinUpc:${v}`)
    .join(' OR ');
  const params = `query=${encodeURIComponent(query)}&dataType=Branded&pageSize=5`;
  const res = await dash.fetch(`${SEARCH}?${params}`, { headers: HEADERS, cache: 3600 });
  if (res.status === 401 || res.status === 403)
    throw new Problem(`FoodData Central answered ${res.status} — check the api.data.gov key.`);
  if (res.status === 429) throw new Problem('FoodData Central answered 429 — too many calls.');
  if (!res.ok) throw new Problem(`FoodData Central answered ${res.status}.`);
  const body = /** @type {any} */ (await res.json());
  const core = code.replace(/^0+/, '');
  const hits = (Array.isArray(body?.foods) ? body.foods : []).filter(
    (f) => String(f?.gtinUpc ?? '').replace(/^0+/, '') === core,
  );
  // The most recently published record of the product wins.
  hits.sort((a, b) => String(b.publishedDate ?? '').localeCompare(String(a.publishedDate ?? '')));
  return hits[0] ?? null;
}

function show(food) {
  const map = new Map();
  for (const n of Array.isArray(food.foodNutrients) ? food.foodNutrients : []) {
    const id = num(n?.nutrientId);
    const value = num(n?.value);
    if (id !== null && value !== null && !map.has(id)) map.set(id, value);
  }
  // Branded values are per 100 g (or 100 ml for drinks).
  const unit = String(food.servingSizeUnit ?? '').toLowerCase();
  const base = unit === 'ml' || unit === 'mlt' ? 'ml' : 'g';
  const size = num(food.servingSize);
  const scale = size !== null && size > 0 ? size / 100 : null;
  const kcal = map.get(1008) ?? null;

  $('name').textContent = tidy(food.description) || 'Unnamed product';
  const brand = tidy(food.brandName || food.brandOwner);
  const pkg = String(food.packageWeight ?? '').trim();
  $('brand').textContent = [brand, pkg].filter(Boolean).join(' · ');
  if (kcal !== null && scale !== null) {
    $('kcal').textContent = `${Math.round(kcal * scale)} kcal`;
    const household = tidy(food.householdServingFullText);
    const sizeText = `${Math.round(size)} ${base}`;
    $('serving').textContent = `per serving, ${household ? `${household} · ` : ''}${sizeText}`;
  } else {
    $('kcal').textContent = kcal === null ? '--' : `${Math.round(kcal)} kcal`;
    $('serving').textContent = kcal === null ? '' : `per 100 ${base}`;
  }
  $('perServing').textContent = scale === null ? '' : `Serving`;
  $('per100').textContent = `100 ${base}`;
  const rows = [['Energy', 1008, 'kcal', false], ...ROWS].map(([label, id, u, sub]) => {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = String(label);
    if (sub) th.className = 'sub';
    const v = map.has(id) ? map.get(id) : null;
    const a = document.createElement('td');
    a.textContent = scale === null || v === null ? '' : amount(v * scale, u);
    const b = document.createElement('td');
    b.textContent = amount(v, u);
    tr.append(th, a, b);
    return tr;
  });
  $('rows').replaceChildren(...rows);
  const ingredients = String(food.ingredients ?? '').trim();
  $('ingredients').textContent = ingredients
    ? ingredients.charAt(0) + ingredients.slice(1).toLowerCase()
    : 'No ingredients listed.';
  const cat = String(food.foodCategory ?? '').trim();
  $('source').textContent = ['USDA FoodData Central', cat, `GTIN ${food.gtinUpc}`]
    .filter(Boolean)
    .join(' · ');
  $('product').hidden = false;
}

async function lookup(raw) {
  const code = String(raw ?? '').replace(/\D/g, '');
  codeInput.value = code;
  if (code.length < 8 || code.length > 14) {
    $('product').hidden = true;
    say('Type the 8 to 14 digits under the barcode.');
    return;
  }
  say('');
  try {
    const food = await find(code);
    if (!food) {
      $('product').hidden = true;
      say(`No branded food has the code ${code}. FoodData Central mostly lists US products.`);
      return;
    }
    show(food);
    const prop = String(dash.props.barcode ?? '');
    dash.storage
      .set('last', { code, prop })
      .catch((err) => dash.log('not saved:', err.code ?? err));
  } catch (err) {
    $('product').hidden = true;
    if (err instanceof Problem) say(err.message);
    else if (err?.code) say(`Could not reach FoodData Central (${err.code}).`);
    else {
      say('FoodData Central sent something unexpected.');
      dash.log('barcode lookup failed:', String(err));
    }
  }
}

onSubmit('lookup', () => {
  void lookup(codeInput.value);
});
dash.onProps((props) => void lookup(props.barcode));

// Start from the last code looked up in the pane, unless the setting has changed since.
const last = /** @type {any} */ (await dash.storage.get('last').catch(() => undefined));
if (last?.prop === String(dash.props.barcode ?? '') && typeof last.code === 'string')
  await lookup(last.code);
else await lookup(dash.props.barcode);
