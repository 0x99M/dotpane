// A price book: products with the prices you have seen for them (store, price, size, unit) kept in
// dash.storage, ranked by price per unit with bars, and a live check of a new price against the
// best one saved. No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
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
let money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
let unitMoney = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 3,
});
const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const num = (text) => Number(String(text ?? '').replace(/[^\d.]/g, ''));
let seq = 0;
const newId = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

/** @typedef {{ id: string, store: string, price: number, size: number, unit: string, d: string }} Entry */
/** @type {{ id: string, name: string, entries: Entry[] }[]} */
let book = [];
const raw = await dash.storage.get('book').catch(() => undefined);
if (Array.isArray(raw))
  book = raw
    .filter((p) => p && typeof p === 'object')
    .slice(0, 40)
    .map((p) => ({
      id: String(p.id ?? newId()).slice(0, 20),
      name: String(p.name ?? '').slice(0, 40) || 'Product',
      entries: (Array.isArray(p.entries) ? p.entries : [])
        .filter((e) => e && num(e.price) > 0 && num(e.size) > 0 && String(e.unit) in UNITS)
        .slice(-25)
        .map((e) => ({
          id: String(e.id ?? newId()).slice(0, 20),
          store: String(e.store ?? '').slice(0, 30),
          price: num(e.price),
          size: num(e.size),
          unit: String(e.unit),
          d: /^\d{4}-\d{2}-\d{2}/.test(String(e.d)) ? String(e.d).slice(0, 10) : today(),
        })),
    }));
let current = String((await dash.storage.get('current').catch(() => undefined)) ?? '');
if (!book.some((p) => p.id === current)) current = book[0]?.id ?? '';

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function fail(err) {
  $('error').textContent = `Not saved (${err?.code ?? 'error'})`;
  $('error').hidden = false;
}
const save = () => dash.storage.set('book', book).catch(fail);

function perUnit(e) {
  const [kind, base] = UNITS[e.unit] ?? ['count', 1];
  const [label, per] = kind === 'mass' ? measure[0] : kind === 'volume' ? measure[1] : ['item', 1];
  return { kind, value: (e.price / (e.size * Number(base))) * Number(per), label };
}

// Entries ranked cheapest first, for the product's most common kind of unit.
function ranked(p) {
  const counts = {};
  for (const e of p.entries) {
    const k = UNITS[e.unit]?.[0] ?? 'count';
    counts[k] = (counts[k] ?? 0) + 1;
  }
  const kind = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
  return p.entries
    .map((e) => ({ e, u: perUnit(e) }))
    .filter((x) => x.u.kind === kind)
    .sort((a, b) => a.u.value - b.u.value);
}

function drawProducts() {
  $('products').replaceChildren(
    ...book.map((p) => {
      const li = el('li');
      const btn = el('button', undefined, p.id === current ? 'pick on' : 'pick');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(p.id === current));
      btn.dataset.dashPrivate = '';
      const best = ranked(p)[0];
      btn.append(
        el('span', p.name, 'grow'),
        el('span', best ? `${unitMoney.format(best.u.value)}/${best.u.label}` : 'No prices', 'sub'),
      );
      btn.addEventListener('click', () => {
        current = p.id;
        dash.storage.set('current', current).catch(() => undefined);
        render();
      });
      li.append(btn);
      return li;
    }),
  );
  if (book.length === 0)
    $('products').replaceChildren(el('li', 'Add a product, like rice or olive oil.', 'muted'));
  $('new').hidden = book.length >= 40;
}

function drawEntries() {
  const p = book.find((x) => x.id === current);
  $('title').textContent = p ? p.name : 'No product chosen';
  $('remove').hidden = !p;
  $('remove').dataset.sure = '';
  $('remove').textContent = 'Remove product';
  $('add').hidden = !p;
  if (!p) {
    $('entries').replaceChildren();
    $('check').textContent = '';
    return;
  }
  const list = ranked(p);
  const best = list[0]?.u.value ?? 0;
  const worst = list.at(-1)?.u.value ?? 0;
  const other = p.entries.filter((e) => !list.some((x) => x.e === e));
  $('entries').replaceChildren(
    ...list.map(({ e, u }, i) => {
      const li = el('li', undefined, i === 0 ? 'best' : '');
      li.dataset.dashPrivate = '';
      const info = el('div', undefined, 'info');
      const top = el('div', undefined, 'line');
      top.append(
        el('b', e.store || 'Store not named', 'grow'),
        el('span', `${unitMoney.format(u.value)} / ${u.label}`, 'num'),
      );
      const bottom = el('div', undefined, 'line');
      bottom.append(
        el(
          'span',
          `${money.format(e.price)} for ${e.size} ${e.unit} · ${new Date(`${e.d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' })}`,
          'sub grow',
        ),
        el(
          'span',
          i === 0 ? 'Best' : `+${Math.round((u.value / best - 1) * 100)}%`,
          i === 0 ? 'tag' : 'sub',
        ),
      );
      const track = el('div', undefined, 'track');
      const fill = el('i');
      fill.style.width = `${worst > 0 ? (u.value / worst) * 100 : 0}%`;
      track.append(fill);
      info.append(top, bottom, track);
      const remove = el('button', '×', 'x');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove the price from ${e.store || 'this store'}`);
      remove.addEventListener('click', () => {
        p.entries = p.entries.filter((x) => x !== e);
        save();
        render();
      });
      li.append(info, remove);
      return li;
    }),
    ...other.map((e) => {
      const li = el('li');
      li.dataset.dashPrivate = '';
      li.append(
        el(
          'span',
          `${e.store || 'Store'}: ${money.format(e.price)} for ${e.size} ${e.unit} (another kind of unit)`,
          'sub grow',
        ),
      );
      const remove = el('button', '×', 'x');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove this price');
      remove.addEventListener('click', () => {
        p.entries = p.entries.filter((x) => x !== e);
        save();
        render();
      });
      li.append(remove);
      return li;
    }),
  );
  if (p.entries.length === 0)
    $('entries').replaceChildren(
      el('li', 'Save the prices you see for this product, from any store.', 'muted'),
    );
  check();
}

// Live check of the price being typed against the best saved one.
function check() {
  const p = book.find((x) => x.id === current);
  const e = {
    price: num($('e-price').value),
    size: num($('e-size').value),
    unit: $('e-unit').value,
  };
  if (!p || !(e.price > 0) || !(e.size > 0)) {
    $('check').textContent = '';
    return;
  }
  const u = perUnit(/** @type {any} */ (e));
  const best = ranked(p).find((x) => x.u.kind === u.kind);
  const diff = best ? (u.value / best.u.value - 1) * 100 : 0;
  $('check').textContent = !best
    ? `${unitMoney.format(u.value)} / ${u.label}.`
    : Math.abs(diff) < 0.5
      ? `${unitMoney.format(u.value)} / ${u.label}: the same as the best saved.`
      : diff < 0
        ? `${unitMoney.format(u.value)} / ${u.label}: ${Math.round(-diff)}% cheaper than the best saved. A good buy.`
        : `${unitMoney.format(u.value)} / ${u.label}: ${Math.round(diff)}% dearer than ${best.e.store || 'the best saved'}.`;
  $('check').className = `check ${diff < 0 ? 'good' : ''}`;
}

function render() {
  drawProducts();
  drawEntries();
}

for (const u of Object.keys(UNITS)) {
  const opt = el('option', u);
  opt.value = u;
  $('e-unit').append(opt);
}
for (const id of ['e-price', 'e-size']) $(id).addEventListener('input', check);
$('e-unit').addEventListener('change', check);

$('new').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const name = String($('p-name').value).trim().slice(0, 40);
  if (!name || book.length >= 40) return;
  const p = { id: newId(), name, entries: [] };
  book.push(p);
  current = p.id;
  $('p-name').value = '';
  save();
  dash.storage.set('current', current).catch(() => undefined);
  render();
  $('e-store').focus();
});
$('add').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const p = book.find((x) => x.id === current);
  const price = num($('e-price').value);
  const size = num($('e-size').value);
  if (!p || !(price > 0) || !(size > 0)) return;
  p.entries.push({
    id: newId(),
    store: String($('e-store').value).trim().slice(0, 30),
    price,
    size,
    unit: $('e-unit').value,
    d: today(),
  });
  p.entries = p.entries.slice(-25);
  $('e-price').value = '';
  $('e-size').value = '';
  save();
  render();
});
$('remove').addEventListener('click', () => {
  if ($('remove').dataset.sure !== 'yes') {
    $('remove').dataset.sure = 'yes';
    $('remove').textContent = 'Press again to remove';
    return;
  }
  $('remove').dataset.sure = '';
  $('remove').textContent = 'Remove product';
  book = book.filter((p) => p.id !== current);
  current = book[0]?.id ?? '';
  save();
  render();
});

function applyProps(props) {
  measure = MEASURES[String(props.measure)] ?? MEASURES['100 g or 100 ml'];
  const currency = String(props.currency);
  try {
    money = new Intl.NumberFormat('en', { style: 'currency', currency });
    unitMoney = new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 3,
    });
  } catch {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
    unitMoney = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 3,
    });
  }
  render();
}
dash.onProps(applyProps);
applyProps(dash.props);
