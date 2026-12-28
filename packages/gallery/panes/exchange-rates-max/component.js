// Charts several currency pairs over 30 days to a year. One keyless Frankfurter call an hour
// fetches a year of daily rates from the euro; every pair is crossed from those rates.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const SVG = 'http://www.w3.org/2000/svg';
const CODE = /^[A-Z]{3,5}$/u;
const RANGES = { '30 days': 30, '90 days': 90, '180 days': 180, '1 year': 365 };
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const pairsEl = $('pairs');
const status = $('status');

const state = {
  /** @type {{ base: string, quote: string }[]} */
  pairs: [],
  /** date (YYYY-MM-DD) → { code: units per euro } */
  table: new Map(),
  dates: [],
  days: 90,
  selected: 0,
  flipped: false,
};

const digits = (v) => (v < 1 ? 5 : v < 100 ? 4 : 2);
const fmt = (v) => v.toLocaleString('en', { maximumFractionDigits: digits(v) });
const pct = (v) => `${v > 0 ? '▲ +' : v < 0 ? '▼ −' : ''}${Math.abs(v).toFixed(2)}%`;
const day = (iso, year) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(year ? { year: 'numeric' } : {}),
  });

function parsePairs(raw) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const [base, quote] = String(item)
      .toUpperCase()
      .split(/[/\s-]+/u);
    if (!CODE.test(base ?? '') || !CODE.test(quote ?? '') || base === quote) continue;
    const key = `${base}/${quote}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ base, quote });
    if (out.length === 12) break;
  }
  return out;
}

/** Daily values of base/quote over the last `days` days, oldest first. */
function series(pair, days) {
  const cutoff = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const out = [];
  for (const date of state.dates) {
    if (date < cutoff) continue;
    const row = state.table.get(date);
    const b = pair.base === 'EUR' ? 1 : row[pair.base];
    const q = pair.quote === 'EUR' ? 1 : row[pair.quote];
    if (b > 0 && q > 0) out.push({ date, value: q / b });
  }
  return out;
}

function path(points, w, h, close) {
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const step = points.length > 1 ? w / (points.length - 1) : 0;
  const d = points
    .map(
      (p, i) =>
        `${i ? 'L' : 'M'}${(i * step).toFixed(2)} ${(h - 4 - ((p.value - min) / span) * (h - 8)).toFixed(2)}`,
    )
    .join(' ');
  return close ? `${d} L${w} ${h} L0 ${h} Z` : d;
}

function changeOf(points) {
  if (points.length < 2) return null;
  return ((points.at(-1).value - points[0].value) / points[0].value) * 100;
}

function setChange(el, change) {
  el.classList.remove('up', 'down');
  if (change === null) {
    el.textContent = '';
    return;
  }
  el.textContent = pct(change);
  if (Math.abs(change) >= 0.005) el.classList.add(change > 0 ? 'up' : 'down');
}

function renderList() {
  pairsEl.replaceChildren(
    ...state.pairs.map((pair, i) => {
      const points = series(pair, state.days);
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-current', String(i === state.selected));
      const name = document.createElement('span');
      name.className = 'p-name';
      name.textContent = `${pair.base}/${pair.quote}`;
      const rate = document.createElement('span');
      rate.className = 'p-rate';
      rate.textContent = points.length ? fmt(points.at(-1).value) : '–';
      const spark = document.createElementNS(SVG, 'svg');
      spark.setAttribute('class', 'p-spark');
      spark.setAttribute('viewBox', '0 0 100 18');
      spark.setAttribute('preserveAspectRatio', 'none');
      spark.setAttribute('aria-hidden', 'true');
      if (points.length > 1) {
        const line = document.createElementNS(SVG, 'path');
        line.setAttribute('d', path(points, 100, 18, false));
        spark.append(line);
      }
      const change = document.createElement('span');
      change.className = 'p-change';
      setChange(change, changeOf(points));
      button.append(name, rate, spark, change);
      button.addEventListener('click', () => {
        state.selected = i;
        state.flipped = false;
        render();
      });
      li.append(button);
      return li;
    }),
  );
}

let shown = [];

function renderDetail() {
  const chosen = state.pairs[state.selected];
  if (!chosen) return;
  const pair = state.flipped ? { base: chosen.quote, quote: chosen.base } : chosen;
  shown = series(pair, state.days);
  $('pair').textContent = `${pair.base}/${pair.quote}`;
  $('readout').textContent = '';
  $('cursor').style.visibility = 'hidden';
  if (shown.length === 0) {
    $('last').textContent = '–';
    $('stats').textContent = 'No rates for this pair';
    for (const id of ['change', 'hi', 'lo', 'start', 'end']) $(id).textContent = '';
    $('line').setAttribute('d', '');
    $('area').setAttribute('d', '');
    return;
  }
  const values = shown.map((p) => p.value);
  $('last').textContent = fmt(shown.at(-1).value);
  setChange($('change'), changeOf(shown));
  $('stats').textContent = `1 ${pair.base} in ${pair.quote}`;
  $('hi').textContent = `High ${fmt(Math.max(...values))}`;
  $('lo').textContent = `Low ${fmt(Math.min(...values))}`;
  $('start').textContent = day(shown[0].date, state.days > 180);
  $('end').textContent = day(shown.at(-1).date, state.days > 180);
  $('line').setAttribute('d', shown.length > 1 ? path(shown, 300, 120, false) : '');
  $('area').setAttribute('d', shown.length > 1 ? path(shown, 300, 120, true) : '');
  $('chart').setAttribute(
    'aria-label',
    `${pair.base}/${pair.quote} over ${state.days} days, from ${fmt(shown[0].value)} to ${fmt(shown.at(-1).value)}`,
  );
}

function render() {
  for (const b of $('ranges').querySelectorAll('button'))
    b.setAttribute('aria-pressed', String(Number(b.dataset.days) === state.days));
  renderList();
  renderDetail();
}

$('chart').addEventListener('pointermove', (event) => {
  if (shown.length < 2) return;
  const box = $('chart').getBoundingClientRect();
  if (!box.width) return;
  const x = Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1);
  const i = Math.round(x * (shown.length - 1));
  const at = (i / (shown.length - 1)) * 300;
  const cursor = $('cursor');
  cursor.setAttribute('x1', String(at));
  cursor.setAttribute('x2', String(at));
  cursor.style.visibility = 'visible';
  $('readout').textContent = `${day(shown[i].date, true)}: ${fmt(shown[i].value)}`;
});
$('chart').addEventListener('pointerleave', () => {
  $('cursor').style.visibility = 'hidden';
  $('readout').textContent = '';
});
$('flip').addEventListener('click', () => {
  state.flipped = !state.flipped;
  renderDetail();
});
for (const b of $('ranges').querySelectorAll('button'))
  b.addEventListener('click', () => {
    state.days = Number(b.dataset.days);
    render();
  });

async function load() {
  state.pairs = parsePairs(dash.props.pairs);
  if (state.selected >= state.pairs.length) state.selected = 0;
  if (state.pairs.length === 0) {
    status.textContent = 'Add pairs such as EUR/USD in settings.';
    return;
  }
  const codes = [
    ...new Set(state.pairs.flatMap((p) => [p.base, p.quote]).filter((c) => c !== 'EUR')),
  ];
  const from = new Date(Date.now() - 372 * 864e5).toISOString().slice(0, 10);
  try {
    const res = await dash.fetch(
      `https://api.frankfurter.dev/v2/rates?base=EUR&quotes=${codes.join(',')}&from=${from}`,
      { cache: 3600 },
    );
    if (res.status === 422) {
      status.textContent = 'Frankfurter does not know one of the codes in your pairs.';
      return;
    }
    if (!res.ok) {
      status.textContent = `Frankfurter answered ${res.status}. Trying again in an hour.`;
      return;
    }
    /** @type {{ date: string, quote: string, rate: number }[]} */
    const rows = await res.json();
    const table = new Map();
    for (const r of Array.isArray(rows) ? rows : []) {
      if (typeof r.rate !== 'number' || !(r.rate > 0) || typeof r.date !== 'string') continue;
      if (!table.has(r.date)) table.set(r.date, {});
      table.get(r.date)[r.quote] = r.rate;
    }
    state.table = table;
    state.dates = [...table.keys()].sort();
    status.textContent = '';
    $('date').textContent = state.dates.length ? `Rates of ${day(state.dates.at(-1))}` : '';
    render();
  } catch (err) {
    status.textContent = `Could not reach Frankfurter (${err.code ?? 'network error'}).`;
  }
}

state.days = RANGES[String(dash.props.range)] ?? 90;
render();
dash.refresh(3600, load);
dash.onProps((props) => {
  state.days = RANGES[String(props.range)] ?? state.days;
  load();
});
