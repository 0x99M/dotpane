// Up to six stocks with Finnhub's price and today's change. It asks every 15 minutes while the
// US market is open and hourly otherwise, one quote call per symbol.
const list = document.getElementById('list');
const note = document.getElementById('note');
const updated = document.getElementById('updated');
const ET = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
});
const TIME = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const SYMBOL = /^[A-Z0-9.:^=-]{1,24}$/u;
let tickers = [];
let last = 0;
let run = 0;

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

function dashText(code) {
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Finnhub key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  return `Finnhub call failed (${code})`;
}

/** One quote; resolves to { quote } or { error } and never rejects. */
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
    return q && Number.isFinite(q.c) && q.c > 0 ? { quote: q } : { quote: null };
  } catch (err) {
    return { error: err.code ? dashText(err.code) : 'Could not read the quote' };
  }
}

function row(symbol, result) {
  const li = document.createElement('li');
  const sym = document.createElement('span');
  const price = document.createElement('span');
  const chg = document.createElement('span');
  sym.className = 'sym';
  price.className = 'price';
  sym.textContent = symbol;
  const q = result.quote;
  if (!q) {
    price.textContent = '–';
    chg.className = 'chg none';
    chg.textContent = result.error ? 'Error' : 'No quote';
  } else {
    const d = Number.isFinite(q.d) ? q.d : q.c - q.pc;
    const dp = Number.isFinite(q.dp) ? q.dp : q.pc > 0 ? (d / q.pc) * 100 : 0;
    price.textContent = px(q.c);
    chg.className = `chg ${d > 0 ? 'up' : d < 0 ? 'down' : 'none'}`;
    chg.textContent = `${d > 0 ? '▲ +' : d < 0 ? '▼ −' : '■ '}${num(Math.abs(dp))}%`;
    chg.title = `${d >= 0 ? '+' : '−'}${num(Math.abs(d))} since the previous close`;
  }
  li.append(sym, price, chg);
  return li;
}

async function load() {
  const mine = ++run;
  const asked = tickers;
  if (asked.length === 0) {
    list.replaceChildren();
    note.hidden = false;
    note.textContent = 'Add symbols in the pane settings.';
    return;
  }
  // At most three calls in flight at a time.
  const results = [];
  for (let i = 0; i < asked.length; i += 3)
    results.push(...(await Promise.all(asked.slice(i, i + 3).map(quote))));
  if (mine !== run) return;
  list.replaceChildren(...asked.map((s, i) => row(s, results[i])));
  const error = results.find((r) => r.error)?.error;
  note.hidden = !error;
  note.textContent = error ?? '';
  updated.textContent = `${marketOpen() ? 'Open' : 'Closed'} · ${TIME.format(new Date())}`;
}

function tick(force = false) {
  const wait = marketOpen() ? 890_000 : 3_590_000;
  if (!force && Date.now() - last < wait) return;
  last = Date.now();
  return load();
}

function setProps(props) {
  const raw = Array.isArray(props.tickers) ? props.tickers : [];
  const clean = raw.map((t) => String(t).trim().toUpperCase()).filter((t) => SYMBOL.test(t));
  tickers = [...new Set(clean)].slice(0, 6);
}

setProps(dash.props);
dash.refresh(300, () => tick());
dash.onProps((props) => {
  setProps(props);
  tick(true);
});
