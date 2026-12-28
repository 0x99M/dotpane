// Checks a basket against several shop offers (% off, an amount off over a minimum spend, buy N
// get M free) after each item's own discount, picks the cheapest, and adds shipping and tax.
// The basket and offers are kept in dash.storage. No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const KINDS = { pct: '% off', amt: 'Amount off', bxgy: 'Buy N get M free' };
let money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
let tab = 'basket';
let seq = 0;
const id = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

const num = (v) => {
  const n = Number(String(v ?? '').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const pct = (n) => `${n.toLocaleString('en', { maximumFractionDigits: 1 })}%`;

let state = {
  items: [
    { id: id(), n: 'T-shirt', p: 25, q: 2, o: 0 },
    { id: id(), n: 'Jeans', p: 60, q: 1, o: 10 },
    { id: id(), n: 'Socks', p: 8, q: 3, o: 0 },
  ],
  offers: [
    { id: id(), t: 'pct', v: 20, min: 0, buy: 2, get: 1 },
    { id: id(), t: 'amt', v: 25, min: 100, buy: 2, get: 1 },
    { id: id(), t: 'bxgy', v: 0, min: 0, buy: 2, get: 1 },
  ],
  ship: 4.99,
  tax: 0,
};

function clean(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const items = (Array.isArray(raw.items) ? raw.items : []).slice(0, 30).map((x) => ({
    id: String(x?.id ?? id()).slice(0, 20),
    n: String(x?.n ?? '').slice(0, 40),
    p: clamp(num(x?.p), 0, 1e7),
    q: clamp(Math.round(num(x?.q)) || 1, 1, 99),
    o: clamp(num(x?.o), 0, 100),
  }));
  const offers = (Array.isArray(raw.offers) ? raw.offers : []).slice(0, 6).map((x) => ({
    id: String(x?.id ?? id()).slice(0, 20),
    t: x?.t in KINDS ? x.t : 'pct',
    v: clamp(num(x?.v), 0, 1e7),
    min: clamp(num(x?.min), 0, 1e7),
    buy: clamp(Math.round(num(x?.buy)) || 1, 1, 20),
    get: clamp(Math.round(num(x?.get)) || 1, 1, 20),
  }));
  return { items, offers, ship: clamp(num(raw.ship), 0, 1e6), tax: clamp(num(raw.tax), 0, 50) };
}

const stored = clean(await dash.storage.get('deal').catch(() => undefined));
if (stored) state = stored;
const savedTab = await dash.storage.get('tab').catch(() => undefined);
if (savedTab === 'offers') tab = 'offers';

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('deal', state).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function field(value, label, onInput, opts = {}) {
  const input = el('input');
  input.type = opts.type ?? 'text';
  if (opts.mode) input.inputMode = opts.mode;
  input.value = String(value);
  input.setAttribute('aria-label', label);
  if (opts.max) input.maxLength = opts.max;
  if (opts.className) input.className = opts.className;
  input.addEventListener('input', () => {
    onInput(input.value);
    save();
    compute();
  });
  return input;
}

function offerName(o) {
  if (o.t === 'bxgy') return `Buy ${o.buy}, get ${o.get} free`;
  const v = o.t === 'pct' ? pct(o.v) : money.format(o.v);
  return `${v} off${o.min > 0 ? ` over ${money.format(o.min)}` : ''}`;
}

// What an offer takes off a subtotal: units are the item prices after their own discounts.
function offerSaving(o, sub, units) {
  if (o.t === 'pct') return sub >= o.min ? (sub * clamp(o.v, 0, 100)) / 100 : 0;
  if (o.t === 'amt') return sub >= o.min ? Math.min(o.v, sub) : 0;
  const group = o.buy + o.get;
  return units.reduce((sum, u, i) => (i % group >= o.buy ? sum + u : sum), 0);
}

function renderItems() {
  $('items').replaceChildren(
    ...state.items.map((it) => {
      const li = el('li', undefined, 'row');
      const remove = el('button', '×', 'x');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove ${it.n || 'item'}`);
      remove.addEventListener('click', () => {
        state.items = state.items.filter((x) => x !== it);
        save();
        renderItems();
      });
      li.append(
        field(it.n, 'Item', (v) => (it.n = v.slice(0, 40)), { max: 40 }),
        field(it.p, 'Price', (v) => (it.p = clamp(num(v), 0, 1e7)), { mode: 'decimal' }),
        field(it.q, 'Quantity', (v) => (it.q = clamp(Math.round(num(v)) || 1, 1, 99)), {
          type: 'number',
        }),
        field(it.o, '% off this item', (v) => (it.o = clamp(num(v), 0, 100)), { type: 'number' }),
        remove,
      );
      return li;
    }),
  );
  $('add-item').disabled = state.items.length >= 30;
  compute();
}

/** @type {Map<object, { li: HTMLElement, span: HTMLElement }>} */
const outs = new Map();

function renderOffers() {
  outs.clear();
  $('offers').replaceChildren(
    ...state.offers.map((o) => {
      const li = el('li', undefined, 'offer');
      const kind = el('select');
      kind.setAttribute('aria-label', 'Kind of offer');
      for (const [k, label] of Object.entries(KINDS)) {
        const opt = el('option', label);
        opt.value = k;
        kind.append(opt);
      }
      kind.value = o.t;
      kind.addEventListener('change', () => {
        o.t = kind.value;
        save();
        renderOffers();
      });
      const remove = el('button', '×', 'x');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove offer');
      remove.addEventListener('click', () => {
        state.offers = state.offers.filter((x) => x !== o);
        save();
        renderOffers();
      });
      const parts =
        o.t === 'bxgy'
          ? [
              el('span', 'Buy', 'sub'),
              field(o.buy, 'Buy', (v) => (o.buy = clamp(Math.round(num(v)) || 1, 1, 20)), {
                type: 'number',
              }),
              el('span', 'get', 'sub'),
              field(o.get, 'Get free', (v) => (o.get = clamp(Math.round(num(v)) || 1, 1, 20)), {
                type: 'number',
              }),
            ]
          : [
              field(o.v, o.t === 'pct' ? 'Percent off' : 'Amount off', (v) => (o.v = num(v)), {
                mode: 'decimal',
              }),
              el('span', 'over', 'sub'),
              field(o.min, 'Minimum spend', (v) => (o.min = num(v)), { mode: 'decimal' }),
            ];
      const span = el('span', '', 'out');
      outs.set(o, { li, span });
      li.append(kind, ...parts, span, remove);
      return li;
    }),
  );
  $('add-offer').disabled = state.offers.length >= 6;
  compute();
}

function compute() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  $('panel-basket').hidden = tab !== 'basket';
  $('panel-offers').hidden = tab !== 'offers';

  const full = state.items.reduce((s, it) => s + it.p * it.q, 0);
  /** @type {number[]} */
  const units = [];
  for (const it of state.items) for (let i = 0; i < it.q; i++) units.push(it.p * (1 - it.o / 100));
  units.sort((a, b) => b - a);
  const sub = units.reduce((s, u) => s + u, 0);
  const tax = state.tax / 100;
  const pay = (off) => (sub - off) * (1 + tax) + (units.length ? state.ship : 0);

  const results = state.offers.map((o) => ({ o, off: offerSaving(o, sub, units) }));
  const best = results.reduce((b, r) => (r.off > (b?.off ?? 0) ? r : b), null);
  const off = best?.off ?? 0;

  if (units.length === 0) {
    for (const k of ['total', 'saved', 'best', 'real']) $(k).textContent = '—';
    $('note').textContent = 'Add an item to the basket.';
  } else {
    $('total').textContent = money.format(pay(off));
    $('saved').textContent = money.format(full - sub + off);
    $('best').textContent = best ? offerName(best.o) : 'None';
    $('real').textContent = full > 0 ? pct(((full - sub + off) / full) * 100) : '—';
    const short = results
      .filter((r) => r.o.t !== 'bxgy' && r.off === 0 && r.o.min > sub)
      .map((r) => `${money.format(r.o.min - sub)} more for ${offerName(r.o)}`);
    $('note').textContent =
      `${units.length} ${units.length === 1 ? 'item' : 'items'}, ${money.format(sub)} after item discounts.` +
      (short.length ? ` Spend ${short[0]}.` : ' Offers do not stack: the best one is used.');
  }

  $('plain').textContent = units.length ? `With no offer you pay ${money.format(pay(0))}.` : '';
  for (const r of results) {
    const out = outs.get(r.o);
    if (!out) continue;
    out.li.classList.toggle('best', r === best);
    out.span.textContent = !units.length
      ? '—'
      : r.off > 0
        ? `−${money.format(r.off)} → ${money.format(pay(r.off))}`
        : r.o.t !== 'bxgy' && r.o.min > sub
          ? `${money.format(r.o.min - sub)} short`
          : 'Saves nothing';
  }
}

$('add-item').addEventListener('click', () => {
  state.items.push({ id: id(), n: '', p: 0, q: 1, o: 0 });
  save();
  renderItems();
  /** @type {HTMLInputElement | null} */ ($('items').querySelector('li:last-child input'))?.focus();
});
$('add-offer').addEventListener('click', () => {
  state.offers.push({ id: id(), t: 'pct', v: 10, min: 0, buy: 2, get: 1 });
  save();
  renderOffers();
});
$('ship').addEventListener('input', () => {
  state.ship = clamp(num($('ship').value), 0, 1e6);
  save();
  compute();
});
$('tax').addEventListener('input', () => {
  state.tax = clamp(num($('tax').value), 0, 50);
  save();
  compute();
});
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab === 'offers' ? 'offers' : 'basket';
    dash.storage.set('tab', tab).catch(() => undefined);
    compute();
  });

function applyProps(props) {
  try {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: String(props.currency) });
  } catch {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
  }
  renderOffers();
}

$('ship').value = String(state.ship);
$('tax').value = String(state.tax);
renderItems();
dash.onProps(applyProps);
applyProps(dash.props);
