// One stock in depth: Finnhub quote (5 min in market hours, hourly otherwise), up to 100 daily
// closes from Alpha Vantage (kept in dash.storage, asked once a day), the company profile
// (daily) and the last 7 days of company news (hourly).

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const $ = (id) => /** @type {any} */ (document.getElementById(id));
const ET = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
});
const TIME = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const RANGES = { '1M': 22, '3M': 66, '100 d': 100 };
const HOUR = 3_600_000;

let symbol = '';
let range = '3M';
let history = null;
let lastQuote = 0;
let lastNews = 0;
let profileDay = '';
let historyTried = '';

const isoDay = (d = new Date()) => d.toISOString().slice(0, 10);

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
const signed = (v, digits = 2) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${num(Math.abs(v), digits)}`;
const arrow = (v) => (v > 0 ? '▲' : v < 0 ? '▼' : '■');
const tone = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');

function ago(ms) {
  const min = Math.max(1, Math.round((Date.now() - ms) / 60000));
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function dashText(code, who) {
  if (code === 'PROXY_SECRET_NOT_BOUND')
    return who === 'Alpha Vantage'
      ? 'Add an Alpha Vantage key in the pane settings for the chart'
      : 'Add your Finnhub key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return `${who} took too long — trying again soon`;
  return `${who} call failed (${code})`;
}

function say(id, text, error = false) {
  $(id).textContent = text;
  $(id).classList.toggle('error', error);
}

class Failure extends Error {}

async function finnhub(path, cache) {
  const res = await dash.fetch(`https://finnhub.io/api/v1/${path}`, {
    headers: { 'X-Finnhub-Token': '{{secrets.FINNHUB_KEY}}' },
    cache,
  });
  if (!res.ok) {
    const hint = res.status === 401 || res.status === 403 ? ' — check the key and the symbol' : '';
    throw new Failure(`Finnhub answered ${res.status}${hint}`);
  }
  return /** @type {Promise<any>} */ (res.json());
}

const message = (err, who) =>
  err instanceof Failure
    ? err.message
    : err?.code
      ? dashText(err.code, who)
      : `Could not read ${who}`;

async function loadQuote(asked) {
  /** @type {{ c: number, d: number | null, dp: number | null, h: number, l: number, o: number, pc: number, t: number }} */
  const q = await finnhub(`quote?symbol=${encodeURIComponent(asked)}`, 60);
  if (asked !== symbol) return;
  const change = $('change');
  if (!q || !Number.isFinite(q.c) || q.c <= 0) {
    $('price').textContent = '–';
    change.textContent = '';
    return say('note', `No quote for ${asked} — check the symbol`, true);
  }
  const d = Number.isFinite(q.d) ? q.d : q.c - q.pc;
  const dp = Number.isFinite(q.dp) ? q.dp : q.pc > 0 ? (d / q.pc) * 100 : 0;
  $('price').textContent = px(q.c);
  change.className = tone(d);
  change.textContent = `${arrow(d)} ${signed(d)} (${signed(dp)}%)`;
  const at = Number.isFinite(q.t) && q.t > 0 ? new Date(q.t * 1000) : new Date();
  const when =
    at.toDateString() === new Date().toDateString()
      ? TIME.format(at)
      : `${DAY.format(at)}, ${TIME.format(at)}`;
  say(
    'note',
    `${marketOpen() ? 'Market open' : 'Market closed'} · last price at ${when} · day ${px(q.l)}–${px(q.h)}`,
  );
}

function fact(dl, label, value, href) {
  if (value === '' || value === undefined || value === null) return;
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = label;
  if (href) {
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = value;
    dd.append(a);
  } else dd.textContent = value;
  dl.append(dt, dd);
}

async function loadProfile(asked) {
  /** @type {{ country?: string, currency?: string, exchange?: string, name?: string, ticker?: string, ipo?: string, marketCapitalization?: number, logo?: string, weburl?: string, finnhubIndustry?: string }} */
  const p = await finnhub(`stock/profile2?symbol=${encodeURIComponent(asked)}`, 3600);
  if (asked !== symbol) return;
  profileDay = isoDay();
  const has = p && typeof p.name === 'string' && p.name !== '';
  $('name').textContent = has ? `${p.name} · ${asked}` : asked;
  $('meta').textContent = has ? [p.exchange, p.finnhubIndustry].filter(Boolean).join(' · ') : '';
  const logo = $('logo');
  if (has && typeof p.logo === 'string' && p.logo.startsWith('https://')) {
    logo.src = p.logo;
    logo.hidden = false;
  } else logo.hidden = true;
  const dl = $('facts');
  dl.replaceChildren();
  if (!has) return;
  if (Number.isFinite(p.marketCapitalization) && p.marketCapitalization > 0) {
    const cap = new Intl.NumberFormat('en-US', {
      notation: 'compact',
      maximumFractionDigits: 2,
    }).format(p.marketCapitalization * 1e6);
    fact(dl, 'Market value', `${cap} ${String(p.currency ?? '')}`.trim());
  }
  fact(dl, 'Country', p.country);
  fact(dl, 'Listed since', p.ipo);
  if (typeof p.weburl === 'string' && p.weburl.startsWith('https://'))
    fact(dl, 'Website', new URL(p.weburl).hostname.replace(/^www\./u, ''), p.weburl);
}

async function loadNews(asked) {
  const to = isoDay();
  const from = isoDay(new Date(Date.now() - 7 * 86_400_000));
  /** @type {{ datetime: number, headline: string, source: string, url: string, id: number }[]} */
  const items = await finnhub(
    `company-news?symbol=${encodeURIComponent(asked)}&from=${from}&to=${to}`,
    3600,
  );
  if (asked !== symbol) return;
  const list = Array.isArray(items) ? items : [];
  const seen = new Set();
  const rows = list
    .filter((n) => n && typeof n.headline === 'string' && n.headline.trim() !== '')
    .filter((n) => !seen.has(n.headline) && seen.add(n.headline))
    .sort((a, b) => (b.datetime ?? 0) - (a.datetime ?? 0))
    .slice(0, 12)
    .map((n) => {
      const li = document.createElement('li');
      let head;
      if (typeof n.url === 'string' && n.url.startsWith('https://')) {
        head = document.createElement('a');
        head.href = n.url;
        head.target = '_blank';
        head.rel = 'noopener noreferrer';
      } else {
        head = document.createElement('span');
        head.className = 'headline';
      }
      head.textContent = n.headline;
      const small = document.createElement('small');
      const when = Number.isFinite(n.datetime) && n.datetime > 0 ? ago(n.datetime * 1000) : '';
      small.textContent = [String(n.source ?? ''), when].filter(Boolean).join(' · ');
      li.append(head, small);
      return li;
    });
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'No news in the last 7 days.';
    rows.push(li);
  }
  $('news').replaceChildren(...rows);
}

async function loadHistory(asked) {
  const key = `hist:${asked}`;
  const today = isoDay();
  const kept = /** @type {any} */ (await dash.storage.get(key).catch(() => undefined));
  if (kept && Array.isArray(kept.closes) && Array.isArray(kept.dates)) history = kept;
  if (history?.day === today || historyTried === `${asked}:${today}`) return draw();
  historyTried = `${asked}:${today}`;
  draw();
  try {
    const res = await dash.fetch(
      `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(asked)}&outputsize=compact&apikey={{secrets.ALPHAVANTAGE_KEY}}`,
      { cache: 3600 },
    );
    if (asked !== symbol) return;
    if (!res.ok) return say('chartNote', `Alpha Vantage answered ${res.status}`, true);
    const body = /** @type {any} */ (await res.json());
    const series = body?.['Time Series (Daily)'];
    if (!series || typeof series !== 'object') {
      const text = body?.['Error Message']
        ? `Alpha Vantage has no daily prices for ${asked}`
        : body?.Information || body?.Note
          ? 'Alpha Vantage daily limit reached — the chart updates tomorrow'
          : 'Alpha Vantage sent no prices';
      return say('chartNote', text, true);
    }
    const dates = [];
    const closes = [];
    for (const day of Object.keys(series)
      .filter((d) => DATE.test(d))
      .sort()) {
      const close = Number(series[day]?.['4. close']);
      if (Number.isFinite(close) && close > 0) {
        dates.push(day);
        closes.push(close);
      }
    }
    history = { day: today, dates: dates.slice(-100), closes: closes.slice(-100) };
    await dash.storage.set(key, history);
    // Forget the closes of symbols this pane no longer shows.
    for (const k of await dash.storage.keys().catch(() => []))
      if (k.startsWith('hist:') && k !== key) await dash.storage.remove(k);
    say('chartNote', '');
    draw();
  } catch (err) {
    if (asked === symbol) say('chartNote', message(err, 'Alpha Vantage'), true);
  }
}

function draw() {
  for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('.tabs button')
  ))
    b.setAttribute('aria-pressed', String(b.dataset.range === range));
  const n = RANGES[range] ?? 66;
  const closes = history?.closes?.slice(-n) ?? [];
  const dates = history?.dates?.slice(-n) ?? [];
  if (closes.length < 2) {
    for (const id of ['line', 'area']) $(id).setAttribute('d', '');
    for (const id of ['hi', 'lo', 'from', 'to', 'perf']) $(id).textContent = '';
    if (!$('chartNote').textContent) say('chartNote', 'Waiting for daily prices…');
    return;
  }
  const lo = Math.min(...closes);
  const hi = Math.max(...closes);
  const span = hi - lo || 1;
  const pts = closes.map((c, i) => [
    ((i / (closes.length - 1)) * 400).toFixed(1),
    (150 - ((c - lo) / span) * 135).toFixed(1),
  ]);
  const path = `M${pts.map((p) => p.join(' ')).join(' L')}`;
  $('line').setAttribute('d', path);
  $('area').setAttribute('d', `${path} L400 160 L0 160 Z`);
  $('hi').textContent = px(hi);
  $('lo').textContent = px(lo);
  $('from').textContent = DAY.format(new Date(`${dates[0]}T12:00:00`));
  $('to').textContent = DAY.format(new Date(`${dates[dates.length - 1]}T12:00:00`));
  const pct = ((closes[closes.length - 1] - closes[0]) / closes[0]) * 100;
  const perf = $('perf');
  perf.className = tone(pct);
  perf.textContent = `${arrow(pct)} ${signed(pct)}% over ${range}`;
  $('chart').setAttribute(
    'aria-label',
    `${symbol} daily closes from ${dates[0]} to ${dates[dates.length - 1]}, low ${px(lo)}, high ${px(hi)}`,
  );
  if ($('chartNote').classList.contains('error') === false)
    say('chartNote', `Daily closes from Alpha Vantage, updated ${history.day}`);
}

async function tick(force = false) {
  const asked = symbol;
  const now = Date.now();
  const jobs = [];
  if (force || now - lastQuote >= (marketOpen() ? 290_000 : HOUR - 10_000)) {
    lastQuote = now;
    jobs.push(
      loadQuote(asked).catch((e) => asked === symbol && say('note', message(e, 'Finnhub'), true)),
    );
  }
  if (force || profileDay !== isoDay())
    jobs.push(loadProfile(asked).catch((e) => dash.log('profile:', e.code ?? e.message ?? e)));
  if (force || now - lastNews >= HOUR - 10_000) {
    lastNews = now;
    jobs.push(
      loadNews(asked).catch((e) => {
        const li = document.createElement('li');
        li.textContent = message(e, 'Finnhub');
        $('news').replaceChildren(li);
      }),
    );
  }
  jobs.push(loadHistory(asked));
  await Promise.all(jobs);
}

for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('.tabs button')
))
  button.addEventListener('click', () => {
    range = button.dataset.range ?? '3M';
    draw();
  });

function setProps(props) {
  const next =
    String(props.symbol ?? '')
      .trim()
      .toUpperCase() || 'AAPL';
  if (next !== symbol) {
    history = null;
    say('chartNote', '');
  }
  symbol = next;
  range = Object.hasOwn(RANGES, String(props.range)) ? String(props.range) : '3M';
}

setProps(dash.props);
dash.refresh(300, () => tick());
dash.onProps((props) => {
  setProps(props);
  tick(true);
});
