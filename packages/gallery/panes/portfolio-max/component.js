// Holdings entered in the pane and kept in dash.storage, valued with Finnhub quotes (every 15
// min in US market hours, hourly otherwise): allocation donut, gain or loss per holding and in
// total, and the daily total kept in storage (up to 400 days) drawn as a line.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const SVG = 'http://www.w3.org/2000/svg';
const ET = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
});
const TIME = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const SYMBOL = /^[A-Z0-9.:^=_-]{1,24}$/u;
const DATE = /^\d{4}-\d{2}-\d{2}/u;
const MAX_HOLDINGS = 15;
const KEEP_DAYS = 400;
const COLOURS = [
  '#c9f24d',
  '#1a1c1f',
  '#7a9a1f',
  '#e3f7a8',
  '#6b7280',
  '#3f5800',
  '#b8c0ca',
  '#a6d930',
  '#4a5059',
  '#f2f9d9',
];
const SAMPLE = [
  { symbol: 'AAPL', qty: 10, cost: 150 },
  { symbol: 'MSFT', qty: 4, cost: 310 },
  { symbol: 'NVDA', qty: 20, cost: 95 },
];

/** @type {{ symbol: string, qty: number, cost: number }[]} */
let holdings = [];
/** @type {Record<string, { price?: number, error?: string }>} */
let prices = {};
/** @type {{ d: string, v: number }[]} */
let totals = [];
let last = 0;
let run = 0;
let sample = false;

const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function marketOpen(now = new Date()) {
  const p = Object.fromEntries(ET.formatToParts(now).map((x) => [x.type, x.value]));
  if (p.weekday === 'Sat' || p.weekday === 'Sun') return false;
  const min = Number(p.hour) * 60 + Number(p.minute);
  return min >= 570 && min < 960;
}

function num(v, digits = 2) {
  if (!Number.isFinite(v)) return '–';
  return v.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}
/** Prices below 1 (some crypto) keep four significant digits instead of rounding to 0.00. */
const px = (v) =>
  Number.isFinite(v) && Math.abs(v) < 1 && v !== 0
    ? v.toLocaleString('en-US', { maximumSignificantDigits: 4 })
    : num(v);
const money = (v) => (Number.isFinite(v) ? `$${num(v)}` : '–');
const short = (v) =>
  `$${new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(v)}`;
const signedMoney = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${money(Math.abs(v))}`;
const signedPct = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${num(Math.abs(v))}%`;
const tone = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const arrow = (v) => (v > 0 ? '▲' : v < 0 ? '▼' : '■');
const qtyText = (q) => q.toLocaleString('en-US', { maximumFractionDigits: 8 });

function dashText(code) {
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Finnhub key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  return `Finnhub call failed (${code})`;
}

async function quote(symbol) {
  try {
    const res = await dash.fetch(
      `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}`,
      {
        headers: { 'X-Finnhub-Token': '{{secrets.FINNHUB_KEY}}' },
        cache: 60,
      },
    );
    if (!res.ok)
      return {
        error: `Finnhub answered ${res.status}${res.status === 401 || res.status === 403 ? ' — check the key' : ''}`,
      };
    const q = /** @type {any} */ (await res.json());
    return q && Number.isFinite(q.c) && q.c > 0
      ? { price: q.c }
      : { error: `No quote for ${symbol}` };
  } catch (err) {
    return { error: err.code ? dashText(err.code) : 'Could not read a quote' };
  }
}

function svg(name, attrs) {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function drawDonut(parts, total) {
  const donut = $('donut');
  const r = 100 / (2 * Math.PI);
  const shapes = [
    svg('circle', { cx: 21, cy: 21, r, fill: 'none', stroke: '#e4e7eb', 'stroke-width': 6 }),
  ];
  let start = 0;
  parts.forEach((p, i) => {
    const share = (p.value / total) * 100;
    shapes.push(
      svg('circle', {
        cx: 21,
        cy: 21,
        r,
        fill: 'none',
        stroke: COLOURS[i % COLOURS.length],
        'stroke-width': 6,
        'stroke-dasharray': `${share.toFixed(3)} ${(100 - share).toFixed(3)}`,
        'stroke-dashoffset': (25 - start).toFixed(3),
      }),
    );
    start += share;
  });
  const label = svg('text', { x: 21, y: 22.8 });
  label.textContent = total > 0 ? short(total) : '';
  shapes.push(label);
  donut.replaceChildren(...shapes);
  donut.setAttribute(
    'aria-label',
    parts.length
      ? `Allocation: ${parts.map((p) => `${p.symbol} ${num((p.value / total) * 100, 1)}%`).join(', ')}`
      : 'Allocation: no priced holdings yet',
  );
  $('legend').replaceChildren(
    ...parts.map((p, i) => {
      const li = document.createElement('li');
      const sw = document.createElement('span');
      const name = document.createElement('span');
      const pct = document.createElement('span');
      sw.className = 'swatch';
      sw.style.background = COLOURS[i % COLOURS.length];
      name.textContent = p.symbol;
      pct.textContent = `${num((p.value / total) * 100, 1)}%`;
      li.append(sw, name, pct);
      return li;
    }),
  );
}

function drawHistory() {
  const points = totals.slice(-KEEP_DAYS);
  const note = $('histNote');
  if (points.length < 2) {
    for (const id of ['line', 'area']) $(id).setAttribute('d', '');
    for (const id of ['hi', 'lo', 'from', 'to', 'histPerf']) $(id).textContent = '';
    note.textContent = 'The chart gains a point each day the pane is open.';
    return;
  }
  note.textContent = '';
  const values = points.map((p) => p.v);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const path = `M${values
    .map(
      (v, i) =>
        `${((i / (values.length - 1)) * 400).toFixed(1)} ${(112 - ((v - lo) / span) * 100).toFixed(1)}`,
    )
    .join(' L')}`;
  $('line').setAttribute('d', path);
  $('area').setAttribute('d', `${path} L400 120 L0 120 Z`);
  $('hi').textContent = short(hi);
  $('lo').textContent = short(lo);
  const day = (d) => DAY.format(new Date(`${d}T12:00:00`));
  $('from').textContent = day(points[0].d);
  $('to').textContent = day(points[points.length - 1].d);
  const change = ((values[values.length - 1] - values[0]) / values[0]) * 100;
  const perf = $('histPerf');
  perf.className = tone(change);
  perf.textContent = `${arrow(change)} ${signedPct(change)} over ${points.length} days`;
  $('chart').setAttribute(
    'aria-label',
    `Daily portfolio total from ${points[0].d} to ${points[points.length - 1].d}, low ${money(lo)}, high ${money(hi)}`,
  );
}

function render() {
  const parts = [];
  let total = 0;
  let paid = 0;
  const rows = holdings.map((h) => {
    const tr = document.createElement('tr');
    const cells = Array.from({ length: 5 }, () => document.createElement('td'));
    const name = document.createElement('strong');
    const qty = document.createElement('small');
    name.textContent = h.symbol;
    qty.textContent = `${qtyText(h.qty)}${h.cost > 0 ? ` @ ${px(h.cost)}` : ''}`;
    cells[0].append(name, qty);
    const p = prices[h.symbol];
    if (p?.price) {
      const value = h.qty * p.price;
      total += value;
      parts.push({ symbol: h.symbol, value });
      cells[1].textContent = px(p.price);
      cells[2].textContent = money(value);
      if (h.cost > 0) {
        const gain = value - h.qty * h.cost;
        paid += h.qty * h.cost;
        cells[3].className = tone(gain);
        cells[3].textContent = `${arrow(gain)} ${signedMoney(gain)}`;
        const pct = document.createElement('small');
        pct.className = tone(gain);
        pct.textContent = signedPct((gain / (h.qty * h.cost)) * 100);
        cells[3].append(pct);
      } else {
        paid += value;
        cells[3].textContent = 'No cost';
      }
    } else {
      cells[1].textContent = '–';
      cells[2].textContent = '–';
      cells[3].textContent = p?.error ? 'No price' : '…';
      if (p?.error) cells[3].title = p.error;
    }
    const drop = document.createElement('button');
    drop.className = 'remove';
    drop.type = 'button';
    drop.textContent = '×';
    drop.setAttribute('aria-label', `Remove ${h.symbol}`);
    drop.addEventListener('click', () => {
      holdings = holdings.filter((x) => x !== h);
      sample = false;
      void dash.storage.set('holdings', holdings);
      render();
    });
    cells[4].append(drop);
    tr.append(...cells);
    return tr;
  });
  $('rows').replaceChildren(...rows);
  parts.sort((a, b) => b.value - a.value);
  drawDonut(parts, total);
  $('total').textContent = parts.length ? money(total) : holdings.length ? '–' : '$0.00';
  const gain = total - paid;
  const g = $('gain');
  g.className = tone(gain);
  g.textContent =
    parts.length && paid > 0
      ? `${arrow(gain)} ${signedMoney(gain)} (${signedPct((gain / paid) * 100)})`
      : '';
  drawHistory();
  const errors = Object.values(prices).filter((p) => p.error && !p.error.startsWith('No quote'));
  const missing = Object.values(prices).find((p) => p.error?.startsWith('No quote'));
  const note = $('note');
  note.classList.toggle('error', errors.length > 0 || Boolean(missing));
  note.textContent =
    errors[0]?.error ??
    missing?.error ??
    (holdings.length === 0
      ? 'Add a holding: symbol, quantity and what you paid for each.'
      : sample
        ? 'Sample holdings — remove them and add yours.'
        : 'Prices in USD from Finnhub · crypto as BINANCE:BTCUSDT');
  return { total, complete: holdings.length > 0 && parts.length === holdings.length };
}

/** Keeps today's total, one point a day, replacing today's earlier point. */
async function record(total) {
  const day = today();
  const lastPoint = totals[totals.length - 1];
  const v = Math.round(total * 100) / 100;
  if (lastPoint?.d === day) {
    if (lastPoint.v === v) return;
    lastPoint.v = v;
  } else totals.push({ d: day, v });
  totals = totals.slice(-KEEP_DAYS);
  await dash.storage.set('totals', totals);
}

async function load() {
  const mine = ++run;
  const symbols = [...new Set(holdings.map((h) => h.symbol))];
  const results = [];
  for (let i = 0; i < symbols.length; i += 3)
    results.push(...(await Promise.all(symbols.slice(i, i + 3).map(quote))));
  if (mine !== run) return;
  prices = Object.fromEntries(symbols.map((s, i) => [s, results[i]]));
  $('updated').textContent =
    `${marketOpen() ? 'Market open' : 'Market closed'} · ${TIME.format(new Date())}`;
  const { total, complete } = render();
  // Only a fully priced, real portfolio goes into the history.
  if (complete && !sample) {
    await record(total);
    drawHistory();
  }
}

function tick(force = false) {
  const gap = marketOpen() ? 890_000 : 3_590_000;
  if (!force && Date.now() - last < gap) return;
  last = Date.now();
  return load();
}

$('add').addEventListener('submit', (event) => {
  event.preventDefault();
  const symbol = $('sym').value.trim().toUpperCase();
  const qty = Number($('qty').value);
  const cost = Number($('cost').value);
  const note = $('note');
  if (!SYMBOL.test(symbol) || !(qty > 0)) {
    note.textContent = 'Use a symbol like AAPL and a quantity above 0.';
    note.classList.add('error');
    return;
  }
  // The first holding of your own replaces the sample ones.
  if (sample) holdings = [];
  sample = false;
  const existing = holdings.find((h) => h.symbol === symbol);
  if (!existing && holdings.length >= MAX_HOLDINGS) {
    note.textContent = `Up to ${MAX_HOLDINGS} holdings.`;
    note.classList.add('error');
    return;
  }
  const each = Number.isFinite(cost) && cost > 0 ? cost : 0;
  if (existing) {
    // Buying more: the cost becomes the average paid per unit.
    const both = existing.qty + qty;
    existing.cost =
      existing.cost > 0 && each > 0
        ? (existing.qty * existing.cost + qty * each) / both
        : existing.cost || each;
    existing.qty = both;
  } else holdings.push({ symbol, qty, cost: each });
  $('add').reset();
  void dash.storage.set('holdings', holdings);
  render();
  tick(true);
});

async function start() {
  const [kept, keptTotals] = /** @type {any[]} */ (
    await Promise.all([
      dash.storage.get('holdings').catch(() => undefined),
      dash.storage.get('totals').catch(() => undefined),
    ])
  );
  if (Array.isArray(kept)) {
    holdings = kept
      .filter((h) => h && SYMBOL.test(String(h.symbol)) && Number.isFinite(h.qty) && h.qty > 0)
      .map((h) => ({
        symbol: String(h.symbol),
        qty: h.qty,
        cost: Number.isFinite(h.cost) && h.cost > 0 ? h.cost : 0,
      }))
      .slice(0, MAX_HOLDINGS);
  } else {
    holdings = SAMPLE.map((h) => ({ ...h }));
    sample = true;
  }
  if (Array.isArray(keptTotals)) {
    const byDay = new Map();
    for (const p of keptTotals)
      if (p && DATE.test(String(p.d)) && Number.isFinite(p.v) && p.v >= 0)
        byDay.set(String(p.d).slice(0, 10), p.v);
    totals = [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([d, v]) => ({ d, v }));
  }
  render();
  dash.refresh(300, () => tick());
}

void start();
