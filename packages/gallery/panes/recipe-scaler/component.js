// Scales a recipe's ingredient amounts from the servings it makes to the servings you need.
// Reads "1 1/2 cups", "½ tsp", "200 g", "2-3 cloves"; kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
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
const METRIC = new Set([
  'g',
  'gram',
  'grams',
  'kg',
  'mg',
  'ml',
  'l',
  'litre',
  'litres',
  'liter',
  'liters',
  'dl',
  'cl',
]);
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
const SAMPLE = [
  'Pancakes:',
  '1 1/2 cups flour',
  '3 1/2 tsp baking powder',
  '1 tbsp sugar',
  '¼ tsp salt',
  '1 ¼ cups milk',
  '1 egg',
  '45 g butter, melted',
  'Butter for the pan',
].join('\n');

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
function metric(n, unit) {
  if (unit === 'kg' || unit.startsWith('l')) return String(Math.round(n * 100) / 100);
  if (n < 10) return String(Math.round(n * 10) / 10);
  if (n < 100) return String(Math.round(n));
  if (n < 1000) return String(Math.round(n / 5) * 5);
  return String(Math.round(n / 10) * 10);
}

// One line: a heading ("Sauce:"), a plain line without an amount, or an amount and the rest.
function scaleLine(line, factor) {
  const t = line.trim();
  if (t.endsWith(':')) return { kind: 'head', amount: '', text: t.slice(0, -1) };
  const m = AMOUNT.exec(t);
  const a = m ? value(m[1]) : NaN;
  if (!m || !Number.isFinite(a)) return { kind: 'plain', amount: '', text: t };
  const b = m[2] ? value(m[2]) : NaN;
  const unit = (/^([a-zA-Z]+)/u.exec(m[3])?.[1] ?? '').toLowerCase();
  const fmt = (n) => (METRIC.has(unit) ? metric(n, unit) : nice(n));
  const amount = Number.isFinite(b) ? `${fmt(a * factor)}–${fmt(b * factor)}` : fmt(a * factor);
  return { kind: 'item', amount, text: m[3] };
}

let state = { text: SAMPLE, from: 4, to: 4 };
try {
  const saved = /** @type {any} */ (await dash.storage.get('recipe'));
  if (saved !== null && typeof saved === 'object' && typeof saved.text === 'string')
    state = {
      text: saved.text.slice(0, 3000),
      from: Number.isInteger(saved.from) ? Math.min(Math.max(saved.from, 1), 100) : 4,
      to: Number.isInteger(saved.to) ? Math.min(Math.max(saved.to, 1), 100) : 4,
    };
} catch (err) {
  dash.log('could not read the recipe:', err.code ?? err);
}
let editing = false;
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('recipe', state).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function render() {
  const factor = state.to / state.from;
  $('from').value = String(state.from);
  $('to').textContent = String(state.to);
  $('factor').textContent = `×${Math.round(factor * 100) / 100}`;
  $('list').hidden = editing;
  $('text').hidden = !editing;
  $('edit').textContent = editing ? 'Done' : 'Edit';
  $('edit').setAttribute('aria-pressed', String(editing));
  const lines = state.text.split('\n').filter((l) => l.trim() !== '');
  const parsed = lines.map((l) => scaleLine(l, factor));
  const items = parsed.filter((p) => p.kind === 'item').length;
  $('note').textContent = editing
    ? 'One ingredient per line, amount first'
    : lines.length === 0
      ? 'No ingredients yet'
      : `${items} amount${items === 1 ? '' : 's'} scaled for ${state.to}`;
  $('list').replaceChildren(
    ...parsed.map((p) => {
      const li = document.createElement('li');
      li.className = p.kind === 'item' ? '' : p.kind;
      if (p.kind === 'item') {
        const amt = document.createElement('span');
        amt.className = 'amt';
        amt.textContent = p.amount;
        const rest = document.createElement('span');
        rest.textContent = p.text;
        li.append(amt, rest);
      } else li.textContent = p.text;
      return li;
    }),
  );
}

$('from').addEventListener('change', () => {
  const n = Math.round(Number($('from').value));
  state.from = n >= 1 && n <= 100 ? n : state.from;
  save();
  render();
});
$('less').addEventListener('click', () => {
  state.to = Math.max(1, state.to - 1);
  save();
  render();
});
$('more').addEventListener('click', () => {
  state.to = Math.min(100, state.to + 1);
  save();
  render();
});
$('text').addEventListener('input', () => {
  state.text = String($('text').value).slice(0, 3000);
  save();
});
$('edit').addEventListener('click', () => {
  editing = !editing;
  if (editing) $('text').value = state.text;
  render();
  if (editing) $('text').focus();
});

render();
