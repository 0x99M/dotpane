// Hourly, Finnhub's earnings calendar per symbol (30 days back to 90 ahead) gives upcoming dates
// and recent results; once a day per symbol the EPS surprises (last 4 quarters on the free plan)
// are asked and kept in dash.storage, and the chosen symbol's quarters are drawn as a chart.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const API = 'https://finnhub.io/api/v1';
const HEADERS = { 'X-Finnhub-Token': '{{secrets.FINNHUB_KEY}}' };
const SVG = 'http://www.w3.org/2000/svg';
const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const HOURS = { bmo: 'Before open', amc: 'After close', dmh: 'During market' };
let symbols = [];
let tab = 'Upcoming';
let selected = '';
let rows = [];
/** @type {Record<string, any[]>} */
let surprises = {};
let run = 0;

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const eps = (v) => (finite(v) ? v.toFixed(2) : '–');
const pct = (v) =>
  finite(v) ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}%` : '–';

function addDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
}

function daysUntil(date) {
  const [y, m, d] = date.split('-').map(Number);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((Date.UTC(y, m - 1, d) - today) / 864e5);
}

function left(n) {
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  return n > 0 ? `in ${String(n)} d` : `${String(-n)} d ago`;
}

const dayText = (date) => {
  const [y, m, d] = date.split('-').map(Number);
  return DAY.format(new Date(Date.UTC(y, m - 1, d)));
};

function money(v) {
  if (!finite(v)) return '–';
  return v.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: 1,
  });
}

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

function svg(tag, attrs, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

/** @returns {Promise<any>} */
async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache });
  if (!res.ok) {
    const hint = res.status === 401 || res.status === 403 ? ' — check the key' : '';
    throw new Error(`Finnhub answered ${String(res.status)}${hint}`);
  }
  return res.json();
}

async function calendar(symbol) {
  const body = await get(
    `/calendar/earnings?from=${iso(addDays(-30))}&to=${iso(addDays(90))}&symbol=${encodeURIComponent(symbol)}`,
    3600,
  );
  return Array.isArray(body?.earningsCalendar) ? body.earningsCalendar : [];
}

/** EPS surprises, kept for a day in dash.storage. */
async function surprisesOf(symbol) {
  const key = `eps:${symbol}`;
  const today = iso(new Date());
  /** @type {any} */
  const kept = await dash.storage.get(key);
  if (kept?.day === today && Array.isArray(kept.rows)) return kept.rows;
  const body = await get(`/stock/earnings?symbol=${encodeURIComponent(symbol)}`, 3600);
  const list = (Array.isArray(body) ? body : [])
    .filter((r) => typeof r?.period === 'string')
    .sort((a, b) => a.period.localeCompare(b.period))
    .slice(-4)
    .map((r) => ({
      period: r.period,
      quarter: r.quarter,
      year: r.year,
      actual: r.actual,
      estimate: r.estimate,
      surprisePercent: r.surprisePercent,
    }));
  await dash.storage.set(key, { day: today, rows: list });
  return list;
}

const reported = (r) => finite(r.epsActual);
const beat = (actual, estimate) => finite(actual) && finite(estimate) && actual >= estimate;

function drawTabs() {
  for (const b of document.querySelectorAll('[data-tab]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-tab') === tab));
}

function select(symbol) {
  selected = symbol;
  drawChips();
  drawList();
  drawChart();
}

function drawChips() {
  $('chips').replaceChildren(
    ...symbols.map((s) => {
      const b = el('button', '', s);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(s === selected));
      b.addEventListener('click', () => select(s));
      return b;
    }),
  );
}

function item(r) {
  const li = el('li', r.symbol === selected ? 'on' : '');
  li.tabIndex = 0;
  const n = daysUntil(r.date);
  const quarter =
    finite(r.quarter) && finite(r.year) ? ` · Q${String(r.quarter)} ${String(r.year)}` : '';
  const right = el('span', 'right');
  if (reported(r)) {
    const ok = beat(r.epsActual, r.epsEstimate);
    right.append(el('span', `badge ${ok ? 'beat' : 'miss'}`, ok ? 'Beat' : 'Miss'));
  } else right.textContent = `${dayText(r.date)} · ${left(n)}`;
  const meta = reported(r)
    ? `${dayText(r.date)} · EPS ${eps(r.epsActual)} vs ${eps(r.epsEstimate)} · Rev. ${money(r.revenueActual)} vs ${money(r.revenueEstimate)}`
    : `${HOURS[r.hour] ?? 'Time not set'} · EPS est. ${eps(r.epsEstimate)} · Rev. est. ${money(r.revenueEstimate)}`;
  li.append(el('span', 'sym', `${r.symbol}${quarter}`), right, el('span', 'meta', meta));
  const pick = () => select(r.symbol);
  li.addEventListener('click', pick);
  li.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick();
    }
  });
  return li;
}

function drawList() {
  const shown =
    tab === 'Upcoming'
      ? rows.filter((r) => !reported(r)).sort((a, b) => a.date.localeCompare(b.date))
      : rows.filter(reported).sort((a, b) => b.date.localeCompare(a.date));
  if (shown.length === 0) {
    const li = el(
      'li',
      '',
      tab === 'Upcoming'
        ? 'No earnings dates in the next 90 days'
        : 'No reports in the last 30 days',
    );
    li.style.cursor = 'default';
    $('list').replaceChildren(li);
    return;
  }
  $('list').replaceChildren(...shown.map(item));
}

function drawTiles() {
  const next = rows.filter((r) => !reported(r)).sort((a, b) => a.date.localeCompare(b.date))[0];
  $('next').textContent = next ? `${next.symbol} ${left(daysUntil(next.date))}` : 'None in 90 days';
  let beats = 0;
  let total = 0;
  for (const s of symbols)
    for (const q of surprises[s] ?? [])
      if (finite(q.actual) && finite(q.estimate)) {
        total += 1;
        if (q.actual >= q.estimate) beats += 1;
      }
  $('beats').textContent = total > 0 ? `${String(beats)} of ${String(total)}` : '–';
}

function drawChart() {
  const chart = $('chart');
  const list = (surprises[selected] ?? []).filter((q) => finite(q.actual) || finite(q.estimate));
  if (list.length === 0) {
    chart.replaceChildren(
      svg('text', { x: 160, y: 75, 'text-anchor': 'middle' }, `No EPS history for ${selected}`),
    );
    $('summary').textContent = '';
    return;
  }
  const values = list.flatMap((q) => [q.actual, q.estimate]).filter(finite);
  let lo = Math.min(...values, 0);
  let hi = Math.max(...values);
  if (hi - lo < 0.01) hi = lo + 1;
  const padY = (hi - lo) * 0.12;
  lo -= padY;
  hi += padY;
  const top = 12;
  const bottom = 118;
  const y = (v) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  const step = 280 / list.length;
  const nodes = [];
  if (lo < 0 && hi > 0)
    nodes.push(svg('line', { x1: 30, x2: 310, y1: y(0), y2: y(0), class: 'grid' }));
  nodes.push(svg('text', { x: 2, y: top + 4 }, hi.toFixed(2)));
  nodes.push(svg('text', { x: 2, y: bottom }, lo.toFixed(2)));
  list.forEach((q, i) => {
    const x = 30 + step * (i + 0.5);
    if (finite(q.actual) && finite(q.estimate))
      nodes.push(svg('line', { x1: x, x2: x, y1: y(q.estimate), y2: y(q.actual), class: 'stem' }));
    if (finite(q.estimate)) {
      const c = svg('circle', { cx: x, cy: y(q.estimate), r: 5, class: 'est' });
      c.append(svg('title', {}, `Estimate ${eps(q.estimate)}`));
      nodes.push(c);
    }
    if (finite(q.actual)) {
      const c = svg('circle', {
        cx: x,
        cy: y(q.actual),
        r: 5,
        class: beat(q.actual, q.estimate) ? 'beat' : 'miss',
      });
      c.append(svg('title', {}, `Actual ${eps(q.actual)}`));
      nodes.push(c);
    }
    const label =
      finite(q.quarter) && finite(q.year)
        ? `Q${String(q.quarter)} '${String(q.year).slice(-2)}`
        : q.period;
    nodes.push(svg('text', { x, y: 134, 'text-anchor': 'middle' }, label));
    nodes.push(svg('text', { x, y: 147, 'text-anchor': 'middle' }, pct(q.surprisePercent)));
  });
  chart.replaceChildren(...nodes);
  chart.setAttribute(
    'aria-label',
    `${selected} EPS estimate and actual for the last ${String(list.length)} quarters`,
  );
  const beats = list.filter((q) => beat(q.actual, q.estimate)).length;
  const last = list.at(-1);
  $('summary').textContent =
    `${selected}: beat ${String(beats)} of ${String(list.length)} quarters · last surprise ${pct(last?.surprisePercent)}`;
}

async function load() {
  const mine = ++run;
  drawTabs();
  if (symbols.length === 0) {
    rows = [];
    $('list').replaceChildren();
    say('Add symbols in the pane settings');
    return;
  }
  if (!symbols.includes(selected)) selected = symbols[0];
  drawChips();
  try {
    const [lists, history] = await Promise.all([
      Promise.all(symbols.map((s) => calendar(s))),
      Promise.all(symbols.map((s) => surprisesOf(s))),
    ]);
    if (mine !== run) return;
    rows = lists
      .flat()
      .filter((r) => typeof r?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(r.date))
      .filter((r) => typeof r.symbol === 'string');
    surprises = Object.fromEntries(symbols.map((s, i) => [s, history[i]]));
    drawTiles();
    drawList();
    drawChart();
    const time = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    say(`${String(symbols.length)} symbols · updated ${time}`);
  } catch (err) {
    if (mine !== run) return;
    say(err.code ? dashText(err.code) : String(err.message || 'Could not read earnings'), true);
  }
}

function setProps(props) {
  const list = Array.isArray(props.symbols) ? props.symbols : [];
  symbols = [
    ...new Set(list.map((s) => String(s).trim().toUpperCase()).filter((s) => s !== '')),
  ].slice(0, 12);
  tab = props.tab === 'Results' ? 'Results' : 'Upcoming';
}

for (const b of document.querySelectorAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = b.getAttribute('data-tab') === 'Results' ? 'Results' : 'Upcoming';
    drawTabs();
    drawList();
  });

setProps(dash.props);
dash.refresh(3600, load);
dash.onProps((props) => {
  setProps(props);
  void load();
});
