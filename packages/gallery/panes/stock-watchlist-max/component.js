// Up to six stocks: Finnhub quotes (every 15 min in US market hours, hourly otherwise), a 30-day
// sparkline from Alpha Vantage daily closes (kept in dash.storage, asked once a day per symbol)
// and the shares you hold in each, with value and gain or loss.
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
const SYMBOL = /^[A-Z0-9.:^=-]{1,24}$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const SPARK_DAYS = 30;

let tickers = [];
/** @type {Record<string, { quote?: any, error?: string }>} */
let quotes = {};
/** @type {Record<string, { day: string, dates: string[], closes: number[] }>} */
const histories = {};
/** @type {Record<string, { qty: number, cost: number }>} */
let holdings = {};
let sort = 'own';
let last = 0;
let run = 0;
let historyNote = '';
const tried = new Set();

const isoDay = () => new Date().toISOString().slice(0, 10);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
const signed = (v, fmt = num) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v))}`;
const tone = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'none');

function dashText(code, who) {
  if (code === 'PROXY_SECRET_NOT_BOUND')
    return who === 'Alpha Vantage'
      ? 'Add an Alpha Vantage key for sparklines'
      : 'Add your Finnhub key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  return `${who} call failed (${code})`;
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
    return q && Number.isFinite(q.c) && q.c > 0 ? { quote: q } : {};
  } catch (err) {
    return { error: err.code ? dashText(err.code, 'Finnhub') : 'Could not read a quote' };
  }
}

/** Fetches daily closes for one symbol, at most once a day. Returns an error text or ''. */
async function history(symbol) {
  const today = isoDay();
  if (histories[symbol]?.day === today || tried.has(`${symbol}:${today}`)) return '';
  tried.add(`${symbol}:${today}`);
  try {
    const res = await dash.fetch(
      `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(symbol)}&outputsize=compact&apikey={{secrets.ALPHAVANTAGE_KEY}}`,
      { cache: 3600 },
    );
    if (!res.ok) return `Alpha Vantage answered ${res.status}`;
    const body = /** @type {any} */ (await res.json());
    const series = body?.['Time Series (Daily)'];
    if (!series || typeof series !== 'object')
      return body?.['Error Message']
        ? `Alpha Vantage has no daily prices for ${symbol}`
        : body?.Information || body?.Note
          ? 'Alpha Vantage daily limit reached — sparklines update tomorrow'
          : 'Alpha Vantage sent no prices';
    const days = Object.keys(series)
      .filter((d) => DATE.test(d))
      .sort()
      .slice(-SPARK_DAYS);
    const kept = { day: today, dates: [], closes: [] };
    for (const d of days) {
      const close = Number(series[d]?.['4. close']);
      if (Number.isFinite(close) && close > 0) {
        kept.dates.push(d);
        kept.closes.push(close);
      }
    }
    histories[symbol] = kept;
    await dash.storage.set(`hist:${symbol}`, kept);
    return '';
  } catch (err) {
    return err.code ? dashText(err.code, 'Alpha Vantage') : 'Could not read daily prices';
  }
}

function sparkline(symbol, price) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 72 22');
  svg.setAttribute('role', 'img');
  const closes = [...(histories[symbol]?.closes ?? [])];
  if (Number.isFinite(price) && price > 0 && closes.length > 0) closes.push(price);
  if (closes.length < 2) {
    svg.setAttribute('aria-label', `${symbol}: no daily prices yet`);
    return svg;
  }
  const lo = Math.min(...closes);
  const span = Math.max(...closes) - lo || 1;
  const pts = closes.map((c, i) => [
    ((i / (closes.length - 1)) * 68 + 2).toFixed(1),
    (19 - ((c - lo) / span) * 16).toFixed(1),
  ]);
  const line = document.createElementNS(SVG, 'polyline');
  line.setAttribute('class', 'spark');
  line.setAttribute('points', pts.map((p) => p.join(',')).join(' '));
  const dot = document.createElementNS(SVG, 'circle');
  const [x, y] = pts[pts.length - 1];
  dot.setAttribute('class', 'dot');
  dot.setAttribute('cx', x);
  dot.setAttribute('cy', y);
  dot.setAttribute('r', '2.2');
  svg.append(line, dot);
  const pct = ((closes[closes.length - 1] - closes[0]) / closes[0]) * 100;
  svg.setAttribute(
    'aria-label',
    `${symbol} over the last ${closes.length} trading days: ${pct >= 0 ? 'up' : 'down'} ${num(Math.abs(pct))}%`,
  );
  return svg;
}

function figures(symbol) {
  const q = quotes[symbol]?.quote;
  const h = holdings[symbol];
  if (!q) return { symbol, dp: NaN, value: NaN };
  const d = Number.isFinite(q.d) ? q.d : q.c - q.pc;
  const dp = Number.isFinite(q.dp) ? q.dp : q.pc > 0 ? (d / q.pc) * 100 : 0;
  const value = h ? h.qty * q.c : NaN;
  const gain = h && h.cost > 0 ? h.qty * (q.c - h.cost) : NaN;
  return { symbol, q, d, dp, value, gain, h };
}

function render() {
  const rows = tickers.map(figures);
  const key = (r) => (sort === 'value' ? r.value : r.dp);
  if (sort !== 'own')
    rows.sort((a, b) => {
      const x = key(a);
      const y = key(b);
      if (!Number.isFinite(x)) return 1;
      if (!Number.isFinite(y)) return -1;
      return sort === 'worst' ? x - y : y - x;
    });
  $('list').replaceChildren(
    ...rows.map((r) => {
      const li = document.createElement('li');
      const sym = document.createElement('span');
      const price = document.createElement('span');
      const chg = document.createElement('span');
      const hold = document.createElement('span');
      sym.className = 'sym';
      sym.textContent = r.symbol;
      price.className = 'price';
      hold.className = 'hold';
      hold.dataset.dashPrivate = '';
      if (!r.q) {
        price.textContent = '–';
        chg.className = 'chg none';
        chg.textContent = quotes[r.symbol]?.error ? 'Error' : quotes[r.symbol] ? 'No quote' : '…';
      } else {
        price.textContent = px(r.q.c);
        chg.className = `chg ${tone(r.d)}`;
        chg.textContent = `${r.d > 0 ? '▲' : r.d < 0 ? '▼' : '■'} ${signed(r.dp)}%`;
        chg.title = `${signed(r.d)} since the previous close`;
      }
      if (r.h) {
        hold.textContent = money(r.value);
        const small = document.createElement('small');
        small.textContent = Number.isFinite(r.gain)
          ? `${signed(r.gain, money)} · ${num(r.h.qty, r.h.qty % 1 ? 3 : 0)} sh`
          : `${num(r.h.qty, r.h.qty % 1 ? 3 : 0)} shares`;
        small.className = Number.isFinite(r.gain) ? tone(r.gain) : '';
        hold.append(small);
      }
      li.append(sym, sparkline(r.symbol, r.q?.c), price, chg, hold);
      return li;
    }),
  );
  const held = rows.filter((r) => r.h && Number.isFinite(r.value));
  const total = $('total');
  if (held.length === 0) {
    total.textContent = 'Add the shares you hold with Holdings';
    total.className = 'none';
  } else {
    const value = held.reduce((s, r) => s + r.value, 0);
    const withCost = held.filter((r) => Number.isFinite(r.gain));
    const gain = withCost.reduce((s, r) => s + r.gain, 0);
    const cost = withCost.reduce((s, r) => s + r.h.qty * r.h.cost, 0);
    total.textContent =
      withCost.length > 0
        ? `Held ${money(value)} · ${signed(gain, money)} (${signed(cost > 0 ? (gain / cost) * 100 : 0)}%)`
        : `Held ${money(value)}`;
    total.className = withCost.length > 0 ? tone(gain) : '';
  }
  const error = Object.values(quotes).find((x) => x.error)?.error || historyNote;
  const note = $('note');
  note.textContent =
    error || `${marketOpen() ? 'Market open' : 'Market closed'} · Finnhub, Alpha Vantage`;
  note.classList.toggle('error', Boolean(error));
}

async function load() {
  const mine = ++run;
  const asked = tickers;
  const results = [];
  for (let i = 0; i < asked.length; i += 3)
    results.push(...(await Promise.all(asked.slice(i, i + 3).map(quote))));
  if (mine !== run) return;
  quotes = Object.fromEntries(asked.map((s, i) => [s, results[i]]));
  $('updated').textContent = `Updated ${TIME.format(new Date())}`;
  render();
  // Daily closes one symbol at a time: Alpha Vantage's free key wants about one call a second.
  let first = true;
  for (const symbol of asked) {
    if (histories[symbol]?.day === isoDay() || tried.has(`${symbol}:${isoDay()}`)) continue;
    if (!first) await wait(1500);
    first = false;
    if (mine !== run) return;
    const error = await history(symbol);
    if (error) historyNote = error;
    render();
  }
}

function tick(force = false) {
  const gap = marketOpen() ? 890_000 : 3_590_000;
  if (!force && Date.now() - last < gap) return;
  last = Date.now();
  return load();
}

function setProps(props) {
  const raw = Array.isArray(props.tickers) ? props.tickers : [];
  const clean = raw.map((t) => String(t).trim().toUpperCase()).filter((t) => SYMBOL.test(t));
  tickers = [...new Set(clean)].slice(0, 6);
}

// Holdings form: one row of shares and cost per share for each symbol.
function openForm() {
  const fields = $('fields');
  const heads = ['', 'Shares', 'Paid per share'].map((t) => {
    const s = document.createElement('span');
    s.className = 'head';
    s.textContent = t;
    return s;
  });
  fields.replaceChildren(...heads);
  for (const symbol of tickers) {
    const label = document.createElement('label');
    label.textContent = symbol;
    label.htmlFor = `qty-${symbol}`;
    const qty = document.createElement('input');
    const cost = document.createElement('input');
    /** @type {[HTMLInputElement, string, number | undefined][]} */
    const inputs = [
      [qty, 'qty', holdings[symbol]?.qty],
      [cost, 'cost', holdings[symbol]?.cost],
    ];
    for (const [input, name, value] of inputs) {
      input.type = 'number';
      input.min = '0';
      input.step = 'any';
      input.name = `${name}-${symbol}`;
      input.value = Number.isFinite(value) && value > 0 ? String(value) : '';
    }
    qty.id = `qty-${symbol}`;
    cost.setAttribute('aria-label', `${symbol} price paid per share`);
    fields.append(label, qty, cost);
  }
  $('form').hidden = false;
  $('edit').setAttribute('aria-expanded', 'true');
}

function closeForm() {
  $('form').hidden = true;
  $('edit').setAttribute('aria-expanded', 'false');
}

$('edit').addEventListener('click', () => ($('form').hidden ? openForm() : closeForm()));
$('cancel').addEventListener('click', closeForm);
$('form').addEventListener('submit', (event) => {
  event.preventDefault();
  // Holdings of symbols no longer in the list are kept, in case they come back.
  const next = Object.fromEntries(
    Object.entries(holdings).filter(([symbol]) => !tickers.includes(symbol)),
  );
  for (const symbol of tickers) {
    const qty = Number($('form').elements.namedItem(`qty-${symbol}`)?.value);
    const cost = Number($('form').elements.namedItem(`cost-${symbol}`)?.value);
    if (Number.isFinite(qty) && qty > 0)
      next[symbol] = { qty, cost: Number.isFinite(cost) && cost > 0 ? cost : 0 };
  }
  holdings = next;
  void dash.storage.set('holdings', holdings);
  closeForm();
  render();
});
$('sort').addEventListener('change', () => {
  sort = $('sort').value;
  void dash.storage.set('sort', sort);
  render();
});

async function start() {
  setProps(dash.props);
  const [savedHoldings, savedSort] = /** @type {any[]} */ (
    await Promise.all([
      dash.storage.get('holdings').catch(() => undefined),
      dash.storage.get('sort').catch(() => undefined),
    ])
  );
  if (savedHoldings && typeof savedHoldings === 'object') {
    for (const [symbol, h] of Object.entries(savedHoldings))
      if (SYMBOL.test(symbol) && Number.isFinite(h?.qty) && h.qty > 0)
        holdings[symbol] = { qty: h.qty, cost: Number.isFinite(h.cost) ? h.cost : 0 };
  }
  if (['own', 'best', 'worst', 'value'].includes(savedSort)) sort = savedSort;
  $('sort').value = sort;
  for (const symbol of tickers) {
    const kept = /** @type {any} */ (
      await dash.storage.get(`hist:${symbol}`).catch(() => undefined)
    );
    if (kept && Array.isArray(kept.closes) && Array.isArray(kept.dates)) histories[symbol] = kept;
  }
  render();
  dash.refresh(300, () => tick());
  dash.onProps(async (props) => {
    setProps(props);
    // Forget the daily closes of symbols that left the list.
    for (const key of await dash.storage.keys().catch(() => []))
      if (key.startsWith('hist:') && !tickers.includes(key.slice(5)))
        await dash.storage.remove(key);
    for (const symbol of tickers) {
      if (histories[symbol]) continue;
      const kept = /** @type {any} */ (
        await dash.storage.get(`hist:${symbol}`).catch(() => undefined)
      );
      if (kept && Array.isArray(kept.closes)) histories[symbol] = kept;
    }
    tick(true);
  });
}

void start();
