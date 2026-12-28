// Converts a value between units of length, weight, temperature or volume as you type.
// Every unit is a pair of functions to and from a base unit; nothing leaves the pane.
const lin = (id, name, f) => ({
  id,
  name,
  to: (x) => x * f,
  from: (x) => x / f,
});
const CATEGORIES = {
  Length: {
    pair: ['m', 'ft'],
    units: [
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
  },
  Weight: {
    pair: ['kg', 'lb'],
    units: [
      lin('mg', 'Milligrams', 1e-6),
      lin('g', 'Grams', 1e-3),
      lin('kg', 'Kilograms', 1),
      lin('t', 'Tonnes', 1000),
      lin('oz', 'Ounces', 0.028349523125),
      lin('lb', 'Pounds', 0.45359237),
      lin('st', 'Stone', 6.35029318),
    ],
  },
  Temperature: {
    pair: ['°C', '°F'],
    units: [
      { id: '°C', name: 'Celsius', to: (x) => x, from: (c) => c },
      {
        id: '°F',
        name: 'Fahrenheit',
        to: (x) => ((x - 32) * 5) / 9,
        from: (c) => (c * 9) / 5 + 32,
      },
      {
        id: 'K',
        name: 'Kelvin',
        to: (x) => x - 273.15,
        from: (c) => c + 273.15,
      },
    ],
  },
  Volume: {
    pair: ['L', 'gal'],
    units: [
      lin('ml', 'Millilitres', 1e-3),
      lin('L', 'Litres', 1),
      lin('m³', 'Cubic metres', 1000),
      lin('tsp', 'Teaspoons (US)', 0.00492892159375),
      lin('tbsp', 'Tablespoons (US)', 0.01478676478125),
      lin('fl oz', 'Fluid ounces (US)', 0.0295735295625),
      lin('cup', 'Cups (US)', 0.2365882365),
      lin('pt', 'Pints (US)', 0.473176473),
      lin('gal', 'Gallons (US)', 3.785411784),
      lin('UK gal', 'Gallons (UK)', 4.54609),
    ],
  },
};

// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const cat = $('cat');
const from = $('from');
const to = $('to');
const value = $('value');
const result = $('result');
const rate = $('rate');
const number = new Intl.NumberFormat('en', { maximumSignificantDigits: 8 });

function fmt(n) {
  if (!Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a !== 0 && (a >= 1e15 || a < 1e-6)) return n.toExponential(4);
  return number.format(n);
}

function fill(select, items) {
  select.replaceChildren(
    ...items.map(([v, label]) => {
      const option = document.createElement('option');
      option.value = v;
      option.textContent = label;
      return option;
    }),
  );
}

const unit = (select) => CATEGORIES[cat.value].units.find((u) => u.id === select.value);

function convert() {
  const a = unit(from);
  const b = unit(to);
  const text = value.value.replace(/[,\s]/g, '');
  const x = text === '' ? NaN : Number(text);
  rate.textContent = `1 ${a.id} = ${fmt(b.from(a.to(1)))} ${b.id}`;
  if (!Number.isFinite(x)) {
    result.textContent = 'Type a number';
    return;
  }
  result.textContent = `${fmt(b.from(a.to(x)))} ${b.id}`;
  result.title = result.textContent;
}

function setCategory(name) {
  const key = Object.hasOwn(CATEGORIES, name) ? name : 'Length';
  const c = CATEGORIES[key];
  cat.value = key;
  const items = c.units.map((u) => [u.id, `${u.name} (${u.id})`]);
  fill(from, items);
  fill(to, items);
  [from.value, to.value] = c.pair;
  convert();
}

fill(
  cat,
  Object.keys(CATEGORIES).map((k) => [k, k]),
);
cat.addEventListener('change', () => setCategory(cat.value));
for (const el of [from, to]) el.addEventListener('change', convert);
value.addEventListener('input', convert);
$('swap').addEventListener('click', () => {
  [from.value, to.value] = [to.value, from.value];
  convert();
});
dash.onProps((props) => setCategory(String(props.category)));
setCategory(String(dash.props.category));
