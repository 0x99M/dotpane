// Holdings entered in the pane and kept in dash.storage, valued with Finnhub quotes every 15
// minutes while the US market is open and hourly otherwise. Shows each value and the total.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const ET = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
});
const TIME = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const SYMBOL = /^[A-Z0-9.:^=_-]{1,24}$/u;
const MAX_HOLDINGS = 15;
const SAMPLE = [
  { symbol: 'AAPL', qty: 10, cost: 150 },
  { symbol: 'MSFT', qty: 4, cost: 310 },
  { symbol: 'NVDA', qty: 20, cost: 95 },
];

/** @type {{ symbol: string, qty: number, cost: number }[]} */
let holdings = [];
/** @type {Record<string, { price?: number, error?: string }>} */
let prices = {};
let last = 0;
let run = 0;
let sample = false;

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

function save() {
  return dash.storage.set('holdings', holdings);
}

function render() {
  let total = 0;
  let paid = 0;
  let priced = 0;
  const rows = holdings.map((h) => {
    const li = document.createElement('li');
    const what = document.createElement('span');
    const name = document.createElement('strong');
    const small = document.createElement('small');
    const value = document.createElement('span');
    const drop = document.createElement('button');
    what.className = 'what';
    what.dataset.dashPrivate = '';
    value.className = 'value';
    value.dataset.dashPrivate = '';
    drop.className = 'remove';
    drop.type = 'button';
    drop.textContent = '×';
    drop.setAttribute('aria-label', `Remove ${h.symbol}`);
    drop.addEventListener('click', () => {
      holdings = holdings.filter((x) => x !== h);
      sample = false;
      void save();
      render();
    });
    name.textContent = h.symbol;
    const p = prices[h.symbol];
    if (p?.price) {
      value.textContent = money(h.qty * p.price);
      small.textContent = `${qtyText(h.qty)} × ${px(p.price)}`;
      total += h.qty * p.price;
      priced += 1;
      paid += h.qty * (h.cost > 0 ? h.cost : p.price);
    } else {
      value.textContent = '–';
      small.textContent = `${qtyText(h.qty)} · ${p?.error ?? 'waiting for a price'}`;
    }
    what.append(name, small);
    li.append(what, value, drop);
    return li;
  });
  $('list').replaceChildren(...rows);
  $('total').textContent = priced > 0 ? money(total) : holdings.length ? '–' : '$0.00';
  const gain = total - paid;
  const g = $('gain');
  if (priced > 0 && paid > 0) {
    g.className = gain > 0 ? 'up' : gain < 0 ? 'down' : '';
    const pct = num(Math.abs((gain / paid) * 100));
    g.textContent = `${gain > 0 ? '▲ +' : gain < 0 ? '▼ −' : ''}${money(Math.abs(gain))} (${gain >= 0 ? '+' : '−'}${pct}%)`;
  } else g.textContent = '';
  const errors = Object.values(prices).filter((p) => p.error && !p.error.startsWith('No quote'));
  const note = $('note');
  note.classList.toggle('error', errors.length > 0);
  note.textContent =
    errors[0]?.error ??
    (holdings.length === 0
      ? 'Add a holding: symbol, quantity and what you paid for each.'
      : sample
        ? 'Sample holdings — remove them and add yours.'
        : 'Prices in USD from Finnhub · crypto as BINANCE:BTCUSDT');
}

async function load() {
  const mine = ++run;
  const symbols = [...new Set(holdings.map((h) => h.symbol))];
  const results = [];
  for (let i = 0; i < symbols.length; i += 3)
    results.push(...(await Promise.all(symbols.slice(i, i + 3).map(quote))));
  if (mine !== run) return;
  prices = Object.fromEntries(symbols.map((s, i) => [s, results[i]]));
  $('updated').textContent = `${marketOpen() ? 'Open' : 'Closed'} · ${TIME.format(new Date())}`;
  render();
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
  void save();
  render();
  tick(true);
});

async function start() {
  const kept = /** @type {any} */ (await dash.storage.get('holdings').catch(() => undefined));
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
  render();
  dash.refresh(300, () => tick());
}

void start();
