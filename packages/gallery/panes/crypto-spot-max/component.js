// For the coin on the active tab, asks CoinGecko (your Demo API key) every 15 minutes for its
// exchange tickers and compares the chosen exchanges' last price and bid-ask spread; a 24-hour
// price chart is fetched at most once an hour per coin.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const $ = (id) => document.getElementById(id);
const TICKERS_FOR = 840_000;
const CHART_FOR = 3_600_000;
const memory = new Map();
let props = dash.props;
let active = '';

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const sign = (v) => (v >= 0 ? '+' : '−');
const headers = { 'x-cg-demo-api-key': '{{secrets.COINGECKO_KEY}}' };

function list(value, re, max) {
  const raw = Array.isArray(value) ? value : [];
  return [
    ...new Set(raw.map((v) => String(v).trim().toLowerCase()).filter((v) => re.test(v))),
  ].slice(0, max);
}
const coinsOf = () => list(props.coins, /^[a-z0-9-]{1,64}$/u, 5);
const targetOf = () => (/^[A-Z]{3,4}$/u.test(String(props.target)) ? String(props.target) : 'USD');
const fiatOf = (target) => ({ EUR: 'eur', GBP: 'gbp' })[target] ?? 'usd';

function money(value, code) {
  const fiat = ['USD', 'EUR', 'GBP'].includes(code);
  const digits = Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 1 ? 2 : 4;
  const text = new Intl.NumberFormat('en-US', {
    ...(fiat ? { style: 'currency', currency: code } : {}),
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
  return fiat ? text : `${text} ${code}`;
}
const compact = (v) =>
  new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 1,
    style: 'currency',
    currency: 'USD',
  }).format(v);

function say(text) {
  $('message').textContent = text;
  $('message').hidden = false;
}

function problem(res) {
  if (res.status === 401 || res.status === 403)
    return `CoinGecko answered ${res.status} — check the API key.`;
  if (res.status === 429) return 'CoinGecko rate limit reached — the pane tries again soon.';
  return res.status === 404
    ? 'CoinGecko does not know this coin id.'
    : `CoinGecko answered ${res.status}.`;
}

function tabs() {
  $('tabs').replaceChildren(
    ...coinsOf().map((id) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(id === active));
      b.textContent =
        memory.get(id)?.name ?? id.replace(/-/gu, ' ').replace(/^./u, (c) => c.toUpperCase());
      b.addEventListener('click', () => {
        active = id;
        tabs();
        load();
      });
      return b;
    }),
  );
}

function drawTable(entry) {
  const target = targetOf();
  const allowed = list(props.exchanges, /^[a-z0-9_.-]{1,64}$/u, 20);
  const seen = new Set();
  const rows = (entry.tickers ?? []).filter((t) => {
    const id = t.market?.identifier;
    const ok =
      allowed.includes(id) &&
      String(t.target).toUpperCase() === target &&
      finite(t.last) &&
      !t.is_stale &&
      !t.is_anomaly &&
      !seen.has(id);
    if (ok) seen.add(id);
    return ok;
  });
  $('message').hidden = true;
  if (rows.length === 0) {
    $('rows').replaceChildren();
    for (const id of ['avg', 'gap', 'tight']) $(id).textContent = '–';
    return say(
      `None of your exchanges has a fresh ${target} pair for this coin among CoinGecko's top 100 tickers.`,
    );
  }
  const lasts = rows.map((t) => t.last);
  const avg = lasts.reduce((a, b) => a + b, 0) / lasts.length;
  const min = Math.min(...lasts);
  const spreads = rows.filter((t) => finite(t.bid_ask_spread_percentage));
  const tight = spreads.reduce(
    (a, b) => (b.bid_ask_spread_percentage < a.bid_ask_spread_percentage ? b : a),
    spreads[0],
  );
  $('avg').textContent = money(avg, target);
  $('gap').textContent =
    `${money(Math.max(...lasts) - min, target)} (${(((Math.max(...lasts) - min) / min) * 100).toFixed(3)}%)`;
  $('tight').textContent = tight
    ? `${tight.market.name} ${tight.bid_ask_spread_percentage.toFixed(3)}%`
    : '–';
  $('rows').replaceChildren(
    ...rows.map((t) => {
      const tr = document.createElement('tr');
      const diff = ((t.last - avg) / avg) * 100;
      const cells = [
        t.market.name,
        money(t.last, target),
        `${sign(diff)}${Math.abs(diff).toFixed(3)}%`,
        finite(t.bid_ask_spread_percentage) ? `${t.bid_ask_spread_percentage.toFixed(3)}%` : '–',
        finite(t.converted_volume?.usd) ? compact(t.converted_volume.usd) : '–',
      ];
      for (const [i, text] of cells.entries()) {
        const td = document.createElement(i === 0 ? 'th' : 'td');
        if (i === 0) td.scope = 'row';
        const span = document.createElement('span');
        span.textContent = text;
        if (i === 3 && t === tight) span.className = 'best';
        td.append(span);
        tr.append(td);
      }
      return tr;
    }),
  );
}

function drawChart(entry) {
  const points = (entry.chart ?? []).filter(
    (p) => Array.isArray(p) && finite(p[0]) && finite(p[1]),
  );
  const fiat = fiatOf(targetOf()).toUpperCase();
  if (points.length < 2) {
    for (const id of ['line', 'area']) $(id).setAttribute('d', '');
    for (const id of ['day', 'lo', 'hi']) $(id).textContent = '';
    return;
  }
  const values = points.map((p) => p[1]);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const t0 = points[0][0];
  const tw = points.at(-1)[0] - t0 || 1;
  const xy = points.map(
    (p) =>
      `${(((p[0] - t0) / tw) * 300).toFixed(1)} ${(76 - ((p[1] - lo) / span) * 70).toFixed(1)}`,
  );
  $('line').setAttribute('d', `M${xy.join(' L')}`);
  $('area').setAttribute('d', `M0 80 L${xy.join(' L')} L300 80 Z`);
  const change = ((values.at(-1) - values[0]) / values[0]) * 100;
  const day = $('day');
  day.textContent = `${sign(change)}${Math.abs(change).toFixed(2)}%`;
  day.className = change >= 0 ? 'up' : 'down';
  $('lo').textContent = `Low ${money(lo, fiat)}`;
  $('hi').textContent = `High ${money(hi, fiat)}`;
  $('chart').setAttribute(
    'aria-label',
    `${entry.name ?? active} over 24 hours: low ${money(lo, fiat)}, high ${money(hi, fiat)}, ${day.textContent}`,
  );
}

async function load() {
  const coins = coinsOf();
  if (!coins.includes(active)) active = coins[0] ?? '';
  tabs();
  if (!active) return say('Add a CoinGecko coin id, such as bitcoin, in settings.');
  const coin = active;
  const fiat = fiatOf(targetOf());
  const entry = memory.get(coin) ?? { tickersAt: 0, chartAt: 0 };
  memory.set(coin, entry);
  try {
    if (Date.now() - entry.tickersAt > TICKERS_FOR) {
      const res = await dash.fetch(`https://api.coingecko.com/api/v3/coins/${coin}/tickers`, {
        headers,
        cache: 600,
      });
      if (!res.ok) return say(problem(res));
      /** @type {{ name: string, tickers: { target: string, last: number, market: { name: string, identifier: string } }[] }} */
      const data = await res.json();
      Object.assign(entry, { name: data.name, tickers: data.tickers, tickersAt: Date.now() });
    }
    if (Date.now() - entry.chartAt > CHART_FOR || entry.fiat !== fiat) {
      const res = await dash.fetch(
        `https://api.coingecko.com/api/v3/coins/${coin}/market_chart?vs_currency=${fiat}&days=1`,
        { headers, cache: 3600 },
      );
      if (res.ok) {
        /** @type {{ prices: [number, number][] }} */
        const data = await res.json();
        Object.assign(entry, { chart: data.prices, chartAt: Date.now(), fiat });
      } else dash.log('CoinGecko chart answered', res.status);
    }
  } catch (err) {
    say(
      err.code === 'PROXY_SECRET_NOT_BOUND'
        ? 'Add your CoinGecko key in settings.'
        : 'Could not reach CoinGecko — the pane tries again soon.',
    );
    dash.log('CoinGecko call failed:', err.code ?? err);
  }
  if (coin !== active || !entry.tickers) return;
  tabs();
  drawTable(entry);
  drawChart(entry);
  $('updated').textContent =
    `Checked ${new Date(entry.tickersAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

dash.refresh(900, load);
dash.onProps((next) => {
  props = next;
  memory.clear();
  load();
});
