// Compares two or three packs by price per unit: each size is turned into grams, millilitres or
// items, and the price is shown per 100 g, kg, oz or lb (or the volume to match). No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
// Each unit: its kind and how many grams, millilitres or items it is.
const UNITS = {
  g: ['mass', 1],
  kg: ['mass', 1000],
  oz: ['mass', 28.349523125],
  lb: ['mass', 453.59237],
  ml: ['volume', 1],
  l: ['volume', 1000],
  'fl oz': ['volume', 29.5735295625],
  item: ['count', 1],
};
// For each choice in the settings: [mass label, grams], [volume label, ml].
const MEASURES = {
  '100 g or 100 ml': [
    ['100 g', 100],
    ['100 ml', 100],
  ],
  'kg or litre': [
    ['kg', 1000],
    ['litre', 1000],
  ],
  'oz or fl oz': [
    ['oz', 28.349523125],
    ['fl oz', 29.5735295625],
  ],
  'lb or fl oz': [
    ['lb', 453.59237],
    ['fl oz', 29.5735295625],
  ],
};
let measure = MEASURES['100 g or 100 ml'];
let money = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 3,
});
const packs = [
  { price: '3.49', size: '500', unit: 'g' },
  { price: '5.99', size: '1', unit: 'kg' },
  { price: '', size: '', unit: 'g' },
];
/** @type {HTMLElement[]} */
const outs = [];

const num = (text) => Number(String(text).replace(/[^\d.]/g, ''));

// [price per shown unit, label] or null when the pack is not filled in.
function perUnit(p) {
  const price = num(p.price);
  const size = num(p.size);
  if (!(price > 0) || !(size > 0) || !(p.unit in UNITS)) return null;
  const [kind, base] = UNITS[p.unit];
  const [label, per] = kind === 'mass' ? measure[0] : kind === 'volume' ? measure[1] : ['item', 1];
  return { kind, value: (price / (size * Number(base))) * Number(per), label };
}

function update() {
  const results = packs.map(perUnit);
  const filled = results.map((r, i) => ({ r, i })).filter((x) => x.r);
  const kinds = new Set(filled.map((x) => x.r?.kind));
  // One shared label goes in the header; mixed kinds keep their own label on each line.
  const shared = kinds.size === 1 ? filled[0].r?.label : '';
  $('per-head').textContent = shared ? `Per ${shared}` : 'Per unit';
  results.forEach((r, i) => {
    outs[i].textContent = r ? `${money.format(r.value)}${shared ? '' : ` / ${r.label}`}` : '—';
  });
  for (const li of /** @type {NodeListOf<HTMLElement>} */ ($('packs').querySelectorAll('li')))
    li.classList.remove('best');
  if (filled.length < 2) {
    $('verdict').textContent = '—';
    $('detail').textContent = 'Fill in the price and size of at least two packs.';
    return;
  }
  if (kinds.size > 1) {
    $('verdict').textContent = 'Not comparable';
    $('detail').textContent = 'Use the same kind of unit for every pack: weight, volume or items.';
    return;
  }
  const sorted = [...filled].sort((a, b) => (a.r?.value ?? 0) - (b.r?.value ?? 0));
  const best = sorted[0];
  const next = sorted[1];
  const bestValue = best.r?.value ?? 0;
  const worst = sorted.at(-1)?.r?.value ?? bestValue;
  $('packs').children[best.i]?.classList.add('best');
  if ((next.r?.value ?? 0) - bestValue < 1e-9) {
    $('verdict').textContent = 'A tie';
    $('detail').textContent = 'The cheapest packs cost the same per unit.';
    return;
  }
  $('verdict').textContent = `Pack ${'ABC'[best.i]}`;
  const saving = (1 - bestValue / worst) * 100;
  $('detail').textContent =
    `${saving.toLocaleString('en', { maximumFractionDigits: 0 })}% less per ${best.r?.label} than pack ${'ABC'[sorted.at(-1)?.i ?? 0]}.`;
}

function field(value, label, mode) {
  const input = document.createElement('input');
  input.value = value;
  input.inputMode = mode;
  input.setAttribute('aria-label', label);
  return input;
}

$('packs').replaceChildren(
  ...packs.map((p, i) => {
    const li = document.createElement('li');
    li.className = 'row';
    const name = document.createElement('b');
    name.textContent = 'ABC'[i];
    const price = field(p.price, `Pack ${'ABC'[i]} price`, 'decimal');
    const size = field(p.size, `Pack ${'ABC'[i]} size`, 'decimal');
    const unit = document.createElement('select');
    unit.setAttribute('aria-label', `Pack ${'ABC'[i]} unit`);
    for (const u of Object.keys(UNITS)) {
      const opt = document.createElement('option');
      opt.value = u;
      opt.textContent = u;
      unit.append(opt);
    }
    unit.value = p.unit;
    const out = document.createElement('span');
    out.className = 'out';
    outs.push(out);
    price.addEventListener('input', () => {
      p.price = price.value;
      update();
    });
    size.addEventListener('input', () => {
      p.size = size.value;
      update();
    });
    unit.addEventListener('change', () => {
      p.unit = unit.value;
      update();
    });
    li.append(name, price, size, unit, out);
    return li;
  }),
);

function applyProps(props) {
  measure = MEASURES[String(props.measure)] ?? MEASURES['100 g or 100 ml'];
  /** @type {Intl.NumberFormatOptions} */
  const opts = {
    style: 'currency',
    currency: String(props.currency),
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  };
  try {
    money = new Intl.NumberFormat('en', opts);
  } catch {
    money = new Intl.NumberFormat('en', { ...opts, currency: 'USD' });
  }
  update();
}
dash.onProps(applyProps);
applyProps(dash.props);
