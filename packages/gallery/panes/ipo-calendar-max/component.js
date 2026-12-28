// IPO tracker. Once an hour asks Finnhub's IPO calendar (your free key) from 30 or 90 days back to
// the days ahead, and today's price for the 12 latest priced IPOs (each at most hourly), then shows
// Upcoming, Recent (return since IPO, on a chart) and Filed, filtered by exchange and deal size.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const API = 'https://finnhub.io/api/v1';
const HEADERS = { 'X-Finnhub-Token': '{{secrets.FINNHUB_KEY}}' };
const DAY = 86_400_000;
const HOUR = 3_600_000;
const MAX_QUOTES = 12;
const DATE = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

let ahead = 30;
let back = 90;
let exchange = 'All exchanges';
let minDeal = 0;
let tab = 'upcoming';
/** @type {any[]} */
let ipos = [];
/** symbol → { price, at } */
const quotes = new Map();
let loaded = false;

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayOf = (i) => String(i.date ?? '').slice(0, 10);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

function errorText(err) {
  if (err.status === 401 || err.status === 403)
    return `Finnhub answered ${err.status} — check the key`;
  if (err.status === 429) return 'Finnhub is limiting calls — trying again later';
  if (err.status) return `Finnhub answered ${err.status}`;
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Finnhub key in the pane settings';
  if (err.code === 'RATE_LIMITED' || err.code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (err.code === 'PROXY_TIMEOUT') return 'Finnhub took too long — trying again soon';
  return err.code ? `Finnhub call failed (${err.code})` : 'Could not read the IPO calendar';
}

function big(v) {
  if (!Number.isFinite(v) || v <= 0) return '';
  if (v >= 1e9) return `$${(v / 1e9).toLocaleString('en-US', { maximumFractionDigits: 1 })}B`;
  if (v >= 1e6) return `$${(v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 0 })}M`;
  return `$${v.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

const usd = (v) =>
  Number.isFinite(v) ? v.toLocaleString('en-US', { style: 'currency', currency: 'USD' }) : '–';

const pct = (v) =>
  Number.isFinite(v)
    ? `${v > 0 ? '+' : ''}${v.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`
    : '–';

function priceText(p) {
  const text = String(p ?? '').trim();
  if (!text) return 'Price TBA';
  return text
    .split('-')
    .map((x) => `$${x.trim()}`)
    .join('–');
}

/** The IPO price: one number once priced; the middle of a range otherwise. */
function ipoPrice(p) {
  const parts = String(p ?? '')
    .split('-')
    .map((x) => Number.parseFloat(x))
    .filter((x) => Number.isFinite(x) && x > 0);
  return parts.length ? parts.reduce((s, x) => s + x, 0) / parts.length : NaN;
}

function passes(i) {
  if (
    exchange !== 'All exchanges' &&
    !String(i.exchange ?? '')
      .toUpperCase()
      .startsWith(exchange)
  )
    return false;
  if (minDeal > 0 && !(Number(i.totalSharesValue) >= minDeal * 1e6)) return false;
  return i.status !== 'withdrawn';
}

function recent() {
  const today = iso(Date.now());
  return ipos
    .filter((i) => passes(i) && i.status === 'priced' && dayOf(i) <= today && i.symbol)
    .sort((a, b) => dayOf(b).localeCompare(dayOf(a)));
}

function returnOf(i) {
  const now = quotes.get(i.symbol)?.price;
  const at = ipoPrice(i.price);
  return Number.isFinite(now) && now > 0 && at > 0 ? ((now - at) / at) * 100 : NaN;
}

function ipoRow(i, withDay = false) {
  const li = el('li', 'ipo');
  const status = String(i.status ?? 'expected');
  const meta = el('span', 'meta');
  meta.append(
    el('span', `status ${status}`, status),
    [
      withDay && dayOf(i) ? SHORT.format(Date.parse(`${dayOf(i)}T00:00:00Z`)) : '',
      i.symbol,
      i.exchange,
      big(Number(i.totalSharesValue)),
    ]
      .filter(Boolean)
      .join(' · '),
  );
  li.append(
    el('span', 'name', String(i.name ?? i.symbol ?? 'Unnamed company')),
    el('span', 'right', priceText(i.price)),
    meta,
  );
  return li;
}

function drawUpcoming() {
  const today = iso(Date.now());
  const list = ipos
    .filter((i) => passes(i) && dayOf(i) >= today && i.status !== 'filed')
    .sort((a, b) => dayOf(a).localeCompare(dayOf(b)));
  if (list.length === 0) return [el('li', 'empty', 'No IPOs scheduled that match the filters.')];
  const rows = [];
  let last = '';
  for (const i of list) {
    if (dayOf(i) !== last) {
      last = dayOf(i);
      const ms = Date.parse(`${last}T00:00:00Z`);
      const label = Number.isFinite(ms) ? DATE.format(ms) : 'Date TBA';
      rows.push(el('li', 'day', last === today ? `Today · ${label}` : label));
    }
    rows.push(ipoRow(i));
  }
  return rows;
}

function drawRecent() {
  const list = recent();
  if (list.length === 0) return [el('li', 'empty', `No priced IPOs in the last ${back} days.`)];
  return list.map((i) => {
    const r = returnOf(i);
    const li = el('li', 'ipo perf');
    const axis = el('span', 'axis');
    axis.setAttribute('role', 'img');
    axis.setAttribute('aria-label', `Change since IPO ${pct(r)}`);
    if (Number.isFinite(r) && r !== 0) {
      const bar = el('span', r > 0 ? 'up' : 'down');
      bar.style.width = `${(Math.min(100, Math.abs(r)) / 100) * 50}%`;
      axis.append(bar);
    }
    const now = quotes.get(i.symbol)?.price;
    li.append(
      el('span', 'name', String(i.name ?? i.symbol)),
      axis,
      el('span', `right ${r > 0 ? 'pos' : r < 0 ? 'neg' : ''}`, pct(r)),
      el(
        'span',
        'meta',
        [
          SHORT.format(Date.parse(`${dayOf(i)}T00:00:00Z`)),
          i.symbol,
          `IPO ${priceText(i.price)}`,
          Number.isFinite(now) && now > 0 ? `now ${usd(now)}` : 'no price yet',
        ].join(' · '),
      ),
    );
    return li;
  });
}

function drawFiled() {
  const list = ipos
    .filter((i) => passes(i) && i.status === 'filed')
    .sort((a, b) => dayOf(b).localeCompare(dayOf(a)));
  if (list.length === 0) return [el('li', 'empty', 'No new filings in this window.')];
  return list.map((i) => ipoRow(i, true));
}

function draw() {
  if (!loaded) return;
  const today = iso(Date.now());
  const upcoming = ipos.filter((i) => passes(i) && dayOf(i) >= today && i.status !== 'filed');
  const priced = recent();
  const raise = upcoming.reduce((s, i) => s + (Number(i.totalSharesValue) || 0), 0);
  const raised = priced.reduce((s, i) => s + (Number(i.totalSharesValue) || 0), 0);
  const returns = priced.map(returnOf).filter(Number.isFinite);
  $('upLabel').textContent = `Next ${ahead} days`;
  $('up').textContent = `${upcoming.length}${raise ? ` · ${big(raise)}` : ''}`;
  $('pricedLabel').textContent = `Priced, last ${back} days`;
  $('priced').textContent = `${priced.length}${raised ? ` · ${big(raised)}` : ''}`;
  const avg = returns.length ? returns.reduce((s, r) => s + r, 0) / returns.length : NaN;
  $('avg').textContent = pct(avg);
  $('avg').className = avg > 0 ? 'pos' : avg < 0 ? 'neg' : '';
  $('above').textContent = returns.length
    ? `${returns.filter((r) => r > 0).length} of ${returns.length}`
    : '–';
  $('filters').textContent = [
    exchange === 'All exchanges' ? '' : exchange,
    minDeal > 0 ? `deals ≥ $${minDeal}M` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  for (const b of document.querySelectorAll('[data-tab]'))
    b.setAttribute('aria-selected', String(/** @type {HTMLElement} */ (b).dataset.tab === tab));
  const rows = tab === 'recent' ? drawRecent() : tab === 'filed' ? drawFiled() : drawUpcoming();
  $('list').replaceChildren(...rows);
}

/** @returns {Promise<any>} */
async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache });
  if (!res.ok) throw Object.assign(new Error('Finnhub'), { status: res.status });
  return res.json();
}

async function fillQuotes() {
  const want = recent()
    .slice(0, MAX_QUOTES)
    .filter((i) => Date.now() - (quotes.get(i.symbol)?.at ?? 0) > HOUR);
  await Promise.all(
    want.map(async (i) => {
      try {
        const q = await get(`/quote?symbol=${encodeURIComponent(i.symbol)}`, 3600);
        quotes.set(i.symbol, { price: Number(q?.c), at: Date.now() });
      } catch (err) {
        if (err.code) throw err;
        quotes.set(i.symbol, { price: NaN, at: Date.now() });
      }
    }),
  );
}

async function load() {
  const asked = `${ahead}|${back}`;
  try {
    const now = Date.now();
    const body = await get(
      `/calendar/ipo?from=${iso(now - back * DAY)}&to=${iso(now + ahead * DAY)}`,
      3600,
    );
    if (asked !== `${ahead}|${back}`) return;
    ipos = Array.isArray(body?.ipoCalendar) ? body.ipoCalendar : [];
    loaded = true;
    draw();
    await fillQuotes();
    draw();
    say(`Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
  } catch (err) {
    if (asked === `${ahead}|${back}`) say(errorText(err), true);
  }
}

function setProps(props) {
  const n = Math.round(Number(props.daysAhead ?? 30));
  ahead = Number.isFinite(n) ? Math.min(90, Math.max(7, n)) : 30;
  back = String(props.daysBack ?? '90 days') === '30 days' ? 30 : 90;
  exchange = ['NASDAQ', 'NYSE'].includes(String(props.exchange))
    ? String(props.exchange)
    : 'All exchanges';
  const m = Number(props.minDeal ?? 0);
  minDeal = Number.isFinite(m) && m > 0 ? Math.min(5000, m) : 0;
}

for (const b of document.querySelectorAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = String(/** @type {HTMLElement} */ (b).dataset.tab);
    draw();
  });

setProps(dash.props);
dash.refresh(3600, load);
dash.onProps((props) => {
  const before = `${ahead}|${back}`;
  setProps(props);
  if (`${ahead}|${back}` !== before) load();
  else {
    draw();
    fillQuotes()
      .then(draw)
      .catch((err) => say(errorText(err), true));
  }
});
