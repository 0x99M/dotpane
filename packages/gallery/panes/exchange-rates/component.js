// Shows today's exchange rates from a base currency, and how much each one moved since the
// previous day, from the keyless Frankfurter API (blended central bank rates) once an hour.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const list = document.getElementById('list');
const status = document.getElementById('status');
const dateEl = document.getElementById('date');
const title = document.getElementById('title');
const CODE = /^[A-Z]{3,5}$/u;

let names;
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
const code = (value) =>
  String(value ?? '')
    .trim()
    .toUpperCase();
const digits = (v) => (v < 1 ? 5 : v < 100 ? 4 : 2);
const fmt = (v) => v.toLocaleString('en', { maximumFractionDigits: digits(v) });
const isoDay = (d) => d.toISOString().slice(0, 10);
const shortDay = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
  });

function show(message) {
  status.textContent = message;
  if (message) list.replaceChildren();
}

async function load() {
  const base = code(dash.props.base) || 'EUR';
  const quotes = (Array.isArray(dash.props.quotes) ? dash.props.quotes : [])
    .map(code)
    .filter((q) => CODE.test(q) && q !== base)
    .slice(0, 20);
  title.textContent = `1 ${base} in`;
  if (!CODE.test(base)) return show('Set a base currency, such as EUR, in settings.');
  if (quotes.length === 0) return show('Add some currencies to show in settings.');

  const from = isoDay(new Date(Date.now() - 8 * 864e5));
  const url =
    `https://api.frankfurter.dev/v2/rates?base=${base}` +
    `&quotes=${quotes.join(',')}&from=${from}`;
  try {
    const res = await dash.fetch(url, { cache: 3600 });
    if (res.status === 422) return show(`Frankfurter does not know one of these codes.`);
    if (!res.ok) return show(`Frankfurter answered ${res.status}. Trying again in an hour.`);

    /** @type {{ date: string, quote: string, rate: number }[]} */
    const rows = await res.json();
    const byQuote = new Map();
    for (const r of Array.isArray(rows) ? rows : []) {
      if (typeof r.rate !== 'number' || !Number.isFinite(r.rate)) continue;
      if (!byQuote.has(r.quote)) byQuote.set(r.quote, []);
      byQuote.get(r.quote).push(r);
    }
    let newest = '';
    const items = [];
    for (const q of quotes) {
      const series = (byQuote.get(q) ?? []).sort((a, b) => a.date.localeCompare(b.date));
      const last = series.at(-1);
      if (!last) continue;
      if (last.date > newest) newest = last.date;
      const prev = series.at(-2);
      items.push(row(q, last.rate, prev ? ((last.rate - prev.rate) / prev.rate) * 100 : null));
    }
    if (items.length === 0) return show('No rates for these currencies.');
    status.textContent = '';
    dateEl.textContent = newest ? shortDay(newest) : '';
    list.replaceChildren(...items);
  } catch (err) {
    show(`Could not reach Frankfurter (${err.code ?? 'network error'}).`);
  }
}

function row(quote, rate, change) {
  const li = document.createElement('li');
  const parts = ['code', 'name', 'rate', 'change'].map((c) => {
    const span = document.createElement('span');
    span.className = c;
    li.append(span);
    return span;
  });
  parts[0].textContent = quote;
  parts[1].textContent = nameOf(quote);
  parts[2].textContent = fmt(rate);
  if (change === null) {
    parts[3].textContent = 'new';
  } else if (Math.abs(change) < 0.005) {
    parts[3].textContent = 'unchanged';
  } else {
    parts[3].textContent = `${change > 0 ? '▲ +' : '▼ −'}${Math.abs(change).toFixed(2)}%`;
    parts[3].classList.add(change > 0 ? 'up' : 'down');
  }
  return li;
}

dash.refresh(3600, load);
dash.onProps(load);
