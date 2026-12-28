// Converts between units in eleven categories, shows the value in every unit at once, and keeps
// favourite pairs and recent conversions in dash.storage. Cooking converts cups to grams by ingredient.
const lin = (id, name, f) => ({ id, name, to: (x) => x * f, from: (x) => x / f });
// Grams per millilitre, for turning cups and spoons into weights in the Cooking category.
const DENSITY = {
  Water: 1,
  Milk: 1.03,
  'Flour (plain)': 0.53,
  'Sugar (white)': 0.85,
  'Sugar (brown, packed)': 0.93,
  Butter: 0.96,
  Honey: 1.42,
  'Rice (raw)': 0.78,
  'Oats (rolled)': 0.38,
  'Cocoa powder': 0.42,
  'Salt (table)': 1.22,
};
let ingredient = 'Water';
const mass = (id, name, grams) => ({
  id,
  name,
  mass: true,
  to: (x) => (x * grams) / DENSITY[ingredient],
  from: (ml) => (ml * DENSITY[ingredient]) / grams,
});
const CATEGORIES = {
  Length: [
    ['m', 'ft'],
    lin('mm', 'Millimetres', 1e-3),
    lin('cm', 'Centimetres', 1e-2),
    lin('m', 'Metres', 1),
    lin('km', 'Kilometres', 1000),
    lin('in', 'Inches', 0.0254),
    lin('ft', 'Feet', 0.3048),
    lin('yd', 'Yards', 0.9144),
    lin('mi', 'Miles', 1609.344),
    lin('nmi', 'Nautical miles', 1852),
  ],
  Weight: [
    ['kg', 'lb'],
    lin('mg', 'Milligrams', 1e-6),
    lin('g', 'Grams', 1e-3),
    lin('kg', 'Kilograms', 1),
    lin('t', 'Tonnes', 1000),
    lin('oz', 'Ounces', 0.028349523125),
    lin('lb', 'Pounds', 0.45359237),
    lin('st', 'Stone', 6.35029318),
  ],
  Temperature: [
    ['°C', '°F'],
    { id: '°C', name: 'Celsius', to: (x) => x, from: (c) => c },
    { id: '°F', name: 'Fahrenheit', to: (x) => ((x - 32) * 5) / 9, from: (c) => (c * 9) / 5 + 32 },
    { id: 'K', name: 'Kelvin', to: (x) => x - 273.15, from: (c) => c + 273.15 },
  ],
  Volume: [
    ['L', 'gal'],
    lin('ml', 'Millilitres', 1e-3),
    lin('L', 'Litres', 1),
    lin('m³', 'Cubic metres', 1000),
    lin('fl oz', 'Fluid ounces (US)', 0.0295735295625),
    lin('pt', 'Pints (US)', 0.473176473),
    lin('UK pt', 'Pints (UK)', 0.56826125),
    lin('gal', 'Gallons (US)', 3.785411784),
    lin('UK gal', 'Gallons (UK)', 4.54609),
  ],
  Area: [
    ['m²', 'ft²'],
    lin('cm²', 'Square centimetres', 1e-4),
    lin('m²', 'Square metres', 1),
    lin('ha', 'Hectares', 1e4),
    lin('km²', 'Square kilometres', 1e6),
    lin('in²', 'Square inches', 0.00064516),
    lin('ft²', 'Square feet', 0.09290304),
    lin('yd²', 'Square yards', 0.83612736),
    lin('ac', 'Acres', 4046.8564224),
    lin('mi²', 'Square miles', 2589988.110336),
  ],
  Speed: [
    ['km/h', 'mph'],
    lin('m/s', 'Metres a second', 1),
    lin('km/h', 'Kilometres an hour', 1 / 3.6),
    lin('mph', 'Miles an hour', 0.44704),
    lin('kn', 'Knots', 1852 / 3600),
    lin('ft/s', 'Feet a second', 0.3048),
  ],
  Data: [
    ['MB', 'MiB'],
    lin('bit', 'Bits', 1 / 8),
    lin('B', 'Bytes', 1),
    lin('kB', 'Kilobytes', 1e3),
    lin('MB', 'Megabytes', 1e6),
    lin('GB', 'Gigabytes', 1e9),
    lin('TB', 'Terabytes', 1e12),
    lin('KiB', 'Kibibytes', 1024),
    lin('MiB', 'Mebibytes', 1024 ** 2),
    lin('GiB', 'Gibibytes', 1024 ** 3),
    lin('TiB', 'Tebibytes', 1024 ** 4),
  ],
  Energy: [
    ['kcal', 'kJ'],
    lin('J', 'Joules', 1),
    lin('kJ', 'Kilojoules', 1e3),
    lin('cal', 'Calories', 4.184),
    lin('kcal', 'Kilocalories', 4184),
    lin('Wh', 'Watt-hours', 3600),
    lin('kWh', 'Kilowatt-hours', 3.6e6),
    lin('BTU', 'British thermal units', 1055.05585262),
  ],
  Pressure: [
    ['bar', 'psi'],
    lin('Pa', 'Pascals', 1),
    lin('kPa', 'Kilopascals', 1e3),
    lin('bar', 'Bar', 1e5),
    lin('atm', 'Atmospheres', 101325),
    lin('psi', 'Pounds per square inch', 6894.757293168),
    lin('mmHg', 'Millimetres of mercury', 133.322387415),
  ],
  Time: [
    ['h', 'min'],
    lin('ms', 'Milliseconds', 1e-3),
    lin('s', 'Seconds', 1),
    lin('min', 'Minutes', 60),
    lin('h', 'Hours', 3600),
    lin('d', 'Days', 86400),
    lin('wk', 'Weeks', 604800),
    lin('yr', 'Years (365.25 days)', 31557600),
  ],
  Cooking: [
    ['cup', 'g'],
    lin('ml', 'Millilitres', 1),
    lin('tsp', 'Teaspoons (US)', 4.92892159375),
    lin('tbsp', 'Tablespoons (US)', 14.78676478125),
    lin('fl oz', 'Fluid ounces (US)', 29.5735295625),
    lin('cup', 'Cups (US)', 236.5882365),
    lin('m cup', 'Cups (metric)', 250),
    lin('L', 'Litres', 1000),
    mass('g', 'Grams', 1),
    mass('kg', 'Kilograms', 1000),
    mass('oz', 'Ounces', 28.349523125),
    mass('lb', 'Pounds', 453.59237),
  ],
};
const NAMES = Object.keys(CATEGORIES);
const units = (c) => CATEGORIES[c].slice(1);
const findUnit = (c, id) => units(c).find((u) => u.id === id);

// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const tabs = $('tabs');
const from = $('from');
const to = $('to');
const value = $('value');
const result = $('result');
const star = $('star');
const number = new Intl.NumberFormat('en', { maximumSignificantDigits: 8 });
let current = 'Length';

function fmt(n) {
  if (!Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a !== 0 && (a >= 1e15 || a < 1e-6)) return n.toExponential(4);
  return number.format(n);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function fill(select, items) {
  select.replaceChildren(
    ...items.map(([v, label]) => {
      const option = el('option', '', label);
      option.value = v;
      return option;
    }),
  );
}

// Stored lists are checked again on load: only pairs of units this pane knows survive.
const validPair = (p) =>
  p !== null &&
  typeof p === 'object' &&
  NAMES.includes(p.c) &&
  findUnit(p.c, p.from) !== undefined &&
  findUnit(p.c, p.to) !== undefined;
const storedFavs = await dash.storage.get('favourites').catch(() => undefined);
const storedRecent = await dash.storage.get('recent').catch(() => undefined);
let favourites = Array.isArray(storedFavs) ? storedFavs.filter(validPair).slice(0, 20) : [];
let recent = Array.isArray(storedRecent)
  ? storedRecent
      .filter((r) => validPair(r) && typeof r.line === 'string' && Number.isFinite(r.v))
      .slice(0, 12)
  : [];

const timers = {};
function save(key, data) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => {
    dash.storage.set(key, data).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

function amount() {
  const text = value.value.replace(/[,\s]/g, '');
  return text === '' ? NaN : Number(text);
}

const isCurrent = (p) => p.c === current && p.from === from.value && p.to === to.value;

function convert() {
  const a = findUnit(current, from.value);
  const b = findUnit(current, to.value);
  const x = amount();
  $('ingredient-row').hidden = !(current === 'Cooking' && a.mass !== b.mass);
  $('rate').textContent = `1 ${a.id} = ${fmt(b.from(a.to(1)))} ${b.id}`;
  const fav = favourites.some(isCurrent);
  star.textContent = fav ? '★' : '☆';
  star.setAttribute('aria-pressed', String(fav));
  if (!Number.isFinite(x)) {
    result.textContent = 'Type a number';
    $('all').replaceChildren();
    return;
  }
  const base = a.to(x);
  result.textContent = `${fmt(b.from(base))} ${b.id}`;
  result.title = result.textContent;
  $('all').replaceChildren(
    ...units(current).map((u) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.append(el('span', 'num', fmt(u.from(base))), el('span', 'unit', u.name));
      button.setAttribute('aria-label', `${fmt(u.from(base))} ${u.name}, convert to it`);
      if (u.id === b.id) button.className = 'on';
      button.addEventListener('click', () => {
        to.value = u.id;
        userConvert();
      });
      li.append(button);
      return li;
    }),
  );
}

function userConvert() {
  convert();
  remember();
}

// A conversion goes into Recent once the value has stood still for a second and a half.
let recentTimer;
function remember() {
  clearTimeout(recentTimer);
  recentTimer = setTimeout(() => {
    const x = amount();
    if (!Number.isFinite(x)) return;
    const extra = current === 'Cooking' && !$('ingredient-row').hidden ? ` · ${ingredient}` : '';
    const line = `${fmt(x)} ${from.value} = ${result.textContent}${extra}`;
    if (recent[0]?.line === line) return;
    const entry = { c: current, from: from.value, to: to.value, v: x, line, ing: ingredient };
    recent = [entry, ...recent].slice(0, 12);
    save('recent', recent);
    drawLists();
  }, 1500);
}

function listItem(label, sub, onOpen, onRemove) {
  const li = el('li');
  const open = el('button', 'open');
  open.type = 'button';
  open.append(el('span', 'line', label), el('span', 'sub', sub));
  open.addEventListener('click', onOpen);
  li.append(open);
  if (onRemove) {
    const x = el('button', 'x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', `Remove ${label}`);
    x.addEventListener('click', onRemove);
    li.append(x);
  }
  return li;
}

function drawLists() {
  $('favs').replaceChildren(
    ...favourites.map((p) =>
      listItem(
        `${p.from} → ${p.to}`,
        p.c,
        () => setCategory(p.c, [p.from, p.to]),
        () => {
          favourites = favourites.filter((f) => f !== p);
          save('favourites', favourites);
          drawLists();
          convert();
        },
      ),
    ),
  );
  $('no-favs').hidden = favourites.length > 0;
  $('recent').replaceChildren(
    ...recent.map((r) =>
      listItem(r.line, r.c, () => {
        value.value = String(r.v);
        if (Object.hasOwn(DENSITY, r.ing)) ingredient = $('ingredient').value = r.ing;
        setCategory(r.c, [r.from, r.to]);
      }),
    ),
  );
  $('no-recent').hidden = recent.length > 0;
}

function setCategory(name, pair) {
  current = NAMES.includes(name) ? name : 'Length';
  for (const tab of tabs.children) tab.setAttribute('aria-selected', String(tab.value === current));
  const items = units(current).map((u) => [u.id, `${u.name} (${u.id})`]);
  fill(from, items);
  fill(to, items);
  [from.value, to.value] = pair ?? CATEGORIES[current][0];
  convert();
}

tabs.replaceChildren(
  ...NAMES.map((name) => {
    const tab = el('button', '', name);
    tab.type = 'button';
    tab.value = name;
    tab.setAttribute('role', 'tab');
    tab.addEventListener('click', () => setCategory(name));
    return tab;
  }),
);
fill(
  $('ingredient'),
  Object.keys(DENSITY).map((k) => [k, k]),
);
$('ingredient').addEventListener('change', (e) => {
  ingredient = e.target.value;
  userConvert();
});
for (const node of [from, to]) node.addEventListener('change', userConvert);
value.addEventListener('input', userConvert);
$('swap').addEventListener('click', () => {
  [from.value, to.value] = [to.value, from.value];
  userConvert();
});
star.addEventListener('click', () => {
  favourites = favourites.some(isCurrent)
    ? favourites.filter((p) => !isCurrent(p))
    : [...favourites, { c: current, from: from.value, to: to.value }].slice(-20);
  save('favourites', favourites);
  drawLists();
  convert();
});
$('clear-recent').addEventListener('click', () => {
  recent = [];
  save('recent', recent);
  drawLists();
});
dash.onProps((props) => setCategory(String(props.category)));
drawLists();
setCategory(String(dash.props.category));
