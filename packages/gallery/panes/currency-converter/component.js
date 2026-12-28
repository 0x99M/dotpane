// Converts an amount between two currencies with today's rates from the keyless Frankfurter
// API: one call an hour for every rate from the euro; pairs are crossed in the browser.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const CODE = /^[A-Z]{3,5}$/u;
const amountEl = /** @type {HTMLInputElement} */ (document.getElementById('amount'));
const fromEl = /** @type {HTMLSelectElement} */ (document.getElementById('from'));
const toEl = /** @type {HTMLSelectElement} */ (document.getElementById('to'));
const result = document.getElementById('result');
const rateEl = document.getElementById('rate');

let names = null;
try {
  names = new Intl.DisplayNames(['en'], { type: 'currency' });
} catch {
  names = null;
}
const nameOf = (code) => {
  try {
    const name = names?.of(code);
    return name && name !== code ? name : '';
  } catch {
    return '';
  }
};
const code = (v, fallback) => {
  const c = String(v ?? '')
    .trim()
    .toUpperCase();
  return CODE.test(c) ? c : fallback;
};
const digits = (v) => (v === 0 || v >= 1 ? 2 : Math.min(8, 2 - Math.floor(Math.log10(v))));

function money(value, currency) {
  const max = digits(Math.abs(value));
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      currencyDisplay: 'code',
      maximumFractionDigits: max,
    }).format(value);
  } catch {
    return `${value.toLocaleString('en', { maximumFractionDigits: max })} ${currency}`;
  }
}

const state = { amount: 100, from: 'USD', to: 'EUR', rates: {}, date: '' };

/** Units of `c` per euro; the euro itself is 1. */
const perEuro = (c) => (c === 'EUR' ? 1 : state.rates[c]);

function options(select, codes, chosen) {
  select.replaceChildren(
    ...codes.map((c) => {
      const o = document.createElement('option');
      o.value = c;
      const name = nameOf(c);
      o.textContent = name ? `${c} · ${name}` : c;
      return o;
    }),
  );
  select.value = chosen;
}

function show() {
  const from = perEuro(state.from);
  const to = perEuro(state.to);
  if (!(from > 0) || !(to > 0)) {
    result.textContent = '–';
    return;
  }
  const rate = to / from;
  result.textContent = money(state.amount * rate, state.to);
  const day = state.date
    ? new Date(`${state.date}T12:00:00Z`).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
      })
    : '';
  const r = (v) => v.toLocaleString('en', { maximumFractionDigits: 6 });
  rateEl.textContent =
    `1 ${state.from} = ${r(rate)} ${state.to} · 1 ${state.to} = ${r(1 / rate)} ${state.from}` +
    (day ? ` · ${day}` : '');
}

// One call for every pair: the rates from the euro, crossed in the browser.
async function fetchRates() {
  try {
    const res = await dash.fetch('https://api.frankfurter.dev/v2/rates?base=EUR', {
      cache: 3600,
    });
    if (!res.ok) {
      rateEl.textContent = `Frankfurter answered ${res.status}. Trying again in an hour.`;
      return;
    }
    /** @type {{ date: string, quote: string, rate: number }[]} */
    const rows = await res.json();
    const rates = {};
    let date = '';
    for (const r of Array.isArray(rows) ? rows : []) {
      if (typeof r.rate !== 'number' || !(r.rate > 0) || typeof r.quote !== 'string') continue;
      rates[r.quote] = r.rate;
      if (typeof r.date === 'string' && r.date > date) date = r.date;
    }
    state.rates = rates;
    state.date = date;
    const codes = [...new Set(['EUR', ...Object.keys(rates)])].sort();
    if (!codes.includes(state.from))
      rateEl.textContent = `Frankfurter has no rate for ${state.from}.`;
    if (!codes.includes(state.to)) rateEl.textContent = `Frankfurter has no rate for ${state.to}.`;
    options(fromEl, [...new Set([state.from, ...codes])].sort(), state.from);
    options(toEl, [...new Set([state.to, ...codes])].sort(), state.to);
    show();
  } catch (err) {
    rateEl.textContent = `Could not reach Frankfurter (${err.code ?? 'network error'}).`;
  }
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage
      .set('last', { amount: state.amount, from: state.from, to: state.to })
      .catch(() => undefined);
  }, 1500);
}

amountEl.addEventListener('input', () => {
  const v = Number(amountEl.value);
  state.amount = Number.isFinite(v) && v >= 0 ? v : 0;
  show();
  save();
});
fromEl.addEventListener('change', () => {
  state.from = fromEl.value;
  show();
  save();
  fetchRates();
});
toEl.addEventListener('change', () => {
  state.to = toEl.value;
  const row = state.rates[state.to];
  if (row) show();
  save();
});
document.getElementById('swap').addEventListener('click', () => {
  [state.from, state.to] = [state.to, state.from];
  fromEl.value = state.from;
  toEl.value = state.to;
  show();
  save();
});

function fromProps(props, saved) {
  const amount = Number(saved?.amount ?? props.amount);
  state.amount = Number.isFinite(amount) && amount >= 0 ? amount : 100;
  state.from = code(saved?.from ?? props.from, 'USD');
  state.to = code(saved?.to ?? props.to, 'EUR');
  amountEl.value = String(state.amount);
  options(fromEl, [state.from], state.from);
  options(toEl, [state.to], state.to);
}

async function start() {
  let saved;
  try {
    saved = await dash.storage.get('last');
  } catch {
    saved = undefined;
  }
  fromProps(dash.props, saved && typeof saved === 'object' ? saved : undefined);
  dash.refresh(3600, fetchRates);
}

dash.onProps((props) => {
  fromProps(props, undefined);
  save();
  options(
    fromEl,
    [...new Set([state.from, 'EUR', ...Object.keys(state.rates)])].sort(),
    state.from,
  );
  options(toEl, [...new Set([state.to, 'EUR', ...Object.keys(state.rates)])].sort(), state.to);
  show();
});
start();
