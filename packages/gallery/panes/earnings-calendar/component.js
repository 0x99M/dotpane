// Lists the next earnings dates for a watchlist from Finnhub's earnings calendar (one call per
// symbol, hourly, cached for an hour): date, days left, time of day, EPS and revenue estimates.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const MONTH = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' });
const HOURS = { bmo: 'Before open', amc: 'After close', dmh: 'During market' };
let symbols = [];
let days = 90;
let run = 0;

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

function addDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
}

/** Whole days from today to a YYYY-MM-DD date (negative once it has passed). */
function daysUntil(date) {
  const [y, m, d] = date.split('-').map(Number);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((Date.UTC(y, m - 1, d) - today) / 864e5);
}

function left(n) {
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  return n > 0 ? `in ${String(n)} d` : `${String(-n)} d ago`;
}

function money(v) {
  if (!finite(v)) return '–';
  return v.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: 1,
  });
}

const eps = (v) => (finite(v) ? v.toFixed(2) : '–');

function dashText(code) {
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Finnhub key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'Finnhub took too long — trying again soon';
  return `Finnhub call failed (${String(code)})`;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** @returns {Promise<any[]>} */
async function calendar(symbol) {
  const url =
    'https://finnhub.io/api/v1/calendar/earnings' +
    `?from=${iso(new Date())}&to=${iso(addDays(days))}&symbol=${encodeURIComponent(symbol)}`;
  const res = await dash.fetch(url, {
    headers: { 'X-Finnhub-Token': '{{secrets.FINNHUB_KEY}}' },
    cache: 3600,
  });
  if (!res.ok) {
    const hint = res.status === 401 || res.status === 403 ? ' — check the key' : '';
    throw new Error(`Finnhub answered ${String(res.status)}${hint}`);
  }
  /** @type {any} */
  const body = await res.json();
  return Array.isArray(body?.earningsCalendar) ? body.earningsCalendar : [];
}

function row(e) {
  const n = daysUntil(e.date);
  const [, m, d] = e.date.split('-').map(Number);
  const when = el('div', `when${n >= 0 && n <= 7 ? ' soon' : ''}`);
  when.append(
    el('b', '', String(d)),
    el('small', '', MONTH.format(new Date(Date.UTC(2000, m - 1, 1)))),
  );
  const quarter =
    finite(e.quarter) && finite(e.year) ? ` · Q${String(e.quarter)} ${String(e.year)}` : '';
  const li = el('li');
  li.title = e.date;
  li.append(
    when,
    el('span', 'sym', `${e.symbol}${quarter}`),
    el('span', 'left', left(n)),
    el(
      'span',
      'meta',
      `${HOURS[e.hour] ?? 'Time not set'} · EPS est. ${eps(e.epsEstimate)} · Rev. est. ${money(e.revenueEstimate)}`,
    ),
  );
  return li;
}

async function load() {
  const mine = ++run;
  $('range').textContent = `Next ${String(days)} days`;
  if (symbols.length === 0) {
    $('list').replaceChildren();
    say('Add symbols in the pane settings');
    return;
  }
  try {
    const lists = await Promise.all(symbols.map((s) => calendar(s)));
    if (mine !== run) return;
    const rows = lists
      .flat()
      .filter((e) => typeof e?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(e.date))
      .filter((e) => typeof e.symbol === 'string')
      .sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
    $('list').replaceChildren(...rows.map(row));
    if (rows.length === 0) {
      say(`No earnings dates in the next ${String(days)} days`);
      return;
    }
    const time = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    say(`${String(rows.length)} report${rows.length === 1 ? '' : 's'} · updated ${time}`);
  } catch (err) {
    if (mine !== run) return;
    say(err.code ? dashText(err.code) : String(err.message || 'Could not read the calendar'), true);
  }
}

function setProps(props) {
  const list = Array.isArray(props.symbols) ? props.symbols : [];
  symbols = [
    ...new Set(list.map((s) => String(s).trim().toUpperCase()).filter((s) => s !== '')),
  ].slice(0, 20);
  const n = Number(props.days);
  days = Number.isFinite(n) ? Math.min(Math.max(Math.round(n), 7), 120) : 90;
}

setProps(dash.props);
dash.refresh(3600, load);
dash.onProps((props) => {
  setProps(props);
  void load();
});
