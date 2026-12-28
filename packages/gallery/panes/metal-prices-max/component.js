// Spot prices of four metals from gold-api.com every 15 minutes, with a year of daily history
// (with an optional free key, else the pane's own daily samples), ratios against their range and
// a holdings value calculator kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const OZ = 31.1034768; // grams in a troy ounce
const DAY = 86400000;
const HIST_TTL = 12 * 3600000;
const METALS = [
  ['XAU', 'Gold'],
  ['XAG', 'Silver'],
  ['XPT', 'Platinum'],
  ['XPD', 'Palladium'],
];
const NAME = Object.fromEntries(METALS);
const UNITS = {
  'Troy ounce': { per: 1, short: 'oz', other: 'g' },
  Gram: { per: 1 / OZ, short: 'g', other: 'oz' },
  Kilogram: { per: 1000 / OZ, short: 'kg', other: 'g' },
};
const IN_OZ = { oz: 1, g: 1 / OZ, kg: 1000 / OZ };
const RATIOS = [
  ['XAU', 'XAG'],
  ['XAU', 'XPT'],
  ['XPT', 'XPD'],
];
const RANGES = { '1 month': 31, '3 months': 92, '6 months': 183, '1 year': 366 };

const state = {
  tab: 'prices',
  series: 'XAU',
  days: 92,
  /** @type {Record<string, { value: number, usd: number, at: number }>} live prices */
  live: {},
  /** @type {Record<string, { d: string, v: number }[]>} USD per oz, oldest first */
  hist: {},
  /** @type {Record<string, { at: number, points: { d: string, v: number }[] }>} */
  cache: {},
  source: 'none',
  noKeyUntil: 0,
  /** @type {Record<string, [string, number][]>} the pane's own daily USD samples */
  own: {},
  /** @type {{ id: string, m: string, q: number, u: string, paid: number | null, n: string }[]} */
  holdings: [],
  note: '',
  liveNote: '',
};

const today = () => new Date().toISOString().slice(0, 10);

function currency() {
  return /\(([A-Z]{3})\)\s*$/u.exec(String(dash.props.currency ?? ''))?.[1] ?? 'USD';
}

function unit() {
  return UNITS[String(dash.props.unit ?? '')] ?? UNITS['Troy ounce'];
}

function money(value, code = currency()) {
  const whole = code === 'JPY' || code === 'KRW' || Math.abs(value) >= 10000;
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: whole ? 0 : 2,
    }).format(value);
  } catch {
    return `${value.toFixed(whole ? 0 : 2)} ${code}`;
  }
}

function pct(value) {
  if (!Number.isFinite(value)) return '–';
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(Math.abs(value) < 10 ? 2 : 1)}%`;
}

function ratioText(value) {
  return value >= 10 ? value.toFixed(1) : value.toFixed(2);
}

function ago(ms) {
  const min = Math.round((Date.now() - ms) / 60000);
  if (!Number.isFinite(min) || min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function short(day) {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: '2-digit',
  });
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(name, attrs) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function errorText(code) {
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached; trying again later.';
  if (code === 'PROXY_TIMEOUT') return 'gold-api.com took too long; trying again soon.';
  return 'Could not reach gold-api.com.';
}

/* ---------- data ---------- */

async function livePrice(symbol, code) {
  const res = await dash.fetch(`https://api.gold-api.com/price/${symbol}/${code}`, { cache: 300 });
  if (!res.ok) throw new Error(`gold-api.com answered ${res.status}`);
  /** @type {any} */
  const body = await res.json();
  const value = Number(body?.price);
  const rate = Number(body?.exchangeRate);
  if (!Number.isFinite(value) || value <= 0) throw new Error('No price in the answer');
  return {
    value,
    usd: Number.isFinite(rate) && rate > 0 ? value / rate : NaN,
    at: Date.parse(String(body.updatedAt ?? '')),
  };
}

function cleanPoints(rows) {
  const out = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const d = String(row?.day ?? row?.d ?? '').slice(0, 10);
    const v = Number(row?.avg_price ?? row?.max_price ?? row?.min_price ?? row?.v);
    if (/^\d{4}-\d{2}-\d{2}$/u.test(d) && Number.isFinite(v) && v > 0) out.set(d, v);
  }
  return [...out.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([d, v]) => ({ d, v }));
}

/** A year of daily USD averages for one metal, or a status code for why there is none. */
async function fetchHistory(symbol) {
  const end = Math.floor(Date.now() / 3600000) * 3600;
  const q = new URLSearchParams({
    symbol,
    startTimestamp: String(end - 366 * 86400),
    endTimestamp: String(end),
    groupBy: 'day',
    aggregation: 'avg',
    orderBy: 'asc',
  });
  const res = await dash.fetch(`https://api.gold-api.com/history?${q}`, {
    headers: { 'x-api-key': '{{secrets.GOLDAPI_KEY}}' },
    cache: 3600,
  });
  if (res.status === 401 || res.status === 403) return 'key';
  if (res.status === 429) return 'limit';
  if (!res.ok) return `status ${res.status}`;
  return cleanPoints(await res.json());
}

async function loadHistory() {
  if (Date.now() < state.noKeyUntil) return;
  let problem = '';
  for (const [symbol] of METALS) {
    const cached = state.cache[symbol];
    if (cached && Date.now() - cached.at < HIST_TTL && cached.points.length) continue;
    try {
      const got = await fetchHistory(symbol);
      if (typeof got === 'string') {
        problem = got;
        if (got === 'key' || got === 'limit') {
          // Wait an hour before asking again, so a bad key or a used-up limit is not hammered.
          state.noKeyUntil = Date.now() + 3600000;
          break;
        }
        continue;
      }
      state.cache[symbol] = { at: Date.now(), points: got };
      await dash.storage.set(`hist-${symbol}`, state.cache[symbol]).catch(() => undefined);
    } catch (err) {
      if (err?.code === 'PROXY_SECRET_NOT_BOUND') {
        state.noKeyUntil = Date.now() + 3600000;
        problem = 'nokey';
        break;
      }
      dash.log('gold-api.com history failed:', err?.code ?? err);
      problem = 'network';
    }
  }
  state.note =
    problem === 'nokey'
      ? 'Add a free gold-api.com key in settings for a year of history; until then the pane keeps a point a day.'
      : problem === 'key'
        ? 'gold-api.com did not accept the history key in settings.'
        : problem === 'limit'
          ? 'gold-api.com’s free history limit (10 calls an hour) is used up; trying later.'
          : problem
            ? 'History could not be loaded; trying again later.'
            : '';
}

/** Today's USD prices go into the pane's own daily samples (a year kept). */
async function recordSample() {
  const d = today();
  let changed = false;
  for (const [symbol] of METALS) {
    const usd = state.live[symbol]?.usd;
    if (!Number.isFinite(usd)) continue;
    const list = (state.own[symbol] ??= []);
    const last = list[list.length - 1];
    if (last && last[0] === d) {
      if (Math.abs(last[1] - usd) > 1e-9) {
        last[1] = Math.round(usd * 100) / 100;
        changed = true;
      }
    } else {
      list.push([d, Math.round(usd * 100) / 100]);
      changed = true;
    }
    if (list.length > 366) list.splice(0, list.length - 366);
  }
  if (changed) await dash.storage.set('own', state.own).catch(() => undefined);
}

/** Daily USD points per metal: the API's history if fresh enough, else the own samples. */
function buildHistory() {
  const d = today();
  const fromApi = METALS.every(([s]) => state.cache[s]?.points?.length);
  state.source = fromApi ? 'api' : 'own';
  for (const [symbol] of METALS) {
    const base = fromApi
      ? state.cache[symbol].points
      : (state.own[symbol] ?? []).map(([day, v]) => ({ d: day, v }));
    const past = base.filter((p) => p.d < d);
    const usd = state.live[symbol]?.usd;
    state.hist[symbol] = Number.isFinite(usd) ? [...past, { d, v: usd }] : past;
  }
}

function seriesOf(key) {
  if (key !== 'GS') return state.hist[key] ?? [];
  return ratioSeries('XAU', 'XAG');
}

function ratioSeries(a, b) {
  const other = new Map((state.hist[b] ?? []).map((p) => [p.d, p.v]));
  return (state.hist[a] ?? [])
    .filter((p) => other.has(p.d))
    .map((p) => ({ d: p.d, v: p.v / other.get(p.d) }));
}

/* ---------- views ---------- */

function rangeBar(lo, hi, now) {
  const bar = el('span', 'range');
  const fill = el('span', 'dot');
  const at = hi > lo ? ((now - lo) / (hi - lo)) * 100 : 50;
  fill.style.left = `${Math.min(100, Math.max(0, at)).toFixed(1)}%`;
  bar.append(fill);
  return bar;
}

/** A 30-day sparkline cell. */
function spark(hist) {
  const td = el('td', 'wide');
  const from = new Date(Date.now() - 31 * DAY).toISOString().slice(0, 10);
  const points = hist.filter((p) => p.d >= from);
  if (points.length < 2) {
    td.textContent = '–';
    return td;
  }
  const values = points.map((p) => p.v);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const x = (i) => ((i / (points.length - 1)) * 76 + 2).toFixed(1);
  const y = (v) => (hi > lo ? 20 - ((v - lo) / (hi - lo)) * 18 : 11).toFixed(1);
  const line = svg('svg', {
    class: 'spark',
    viewBox: '0 0 80 22',
    role: 'img',
    'aria-label': `30 days: ${pct((values[values.length - 1] / values[0] - 1) * 100)}`,
  });
  line.append(
    svg('path', { d: points.map((p, i) => `${i ? 'L' : 'M'}${x(i)} ${y(p.v)}`).join('') }),
  );
  td.append(line);
  return td;
}

function renderPrices() {
  const u = unit();
  const code = currency();
  $('col-price').textContent = `Per ${u.short}`;
  $('col-other').textContent = `Per ${u.other}`;
  $('prices').replaceChildren(
    ...METALS.map(([symbol, name]) => {
      const tr = document.createElement('tr');
      const live = state.live[symbol];
      const hist = state.hist[symbol] ?? [];
      const prev = hist.length > 1 ? hist[hist.length - 2].v : NaN;
      const change = live && Number.isFinite(prev) ? (live.usd / prev - 1) * 100 : NaN;
      const otherPer = u.other === 'oz' ? 1 : 1 / OZ;
      const head = el('th', '', name);
      head.scope = 'row';
      const price = el('td', 'num strong', live ? money(live.value * u.per, code) : '–');
      const other = el('td', 'num wide muted', live ? money(live.value * otherPer, code) : '–');
      const day = el('td', `num ${change > 0 ? 'up' : change < 0 ? 'down' : ''}`, pct(change));
      const range = el('td', 'wide');
      const since = new Date(Date.now() - 366 * DAY).toISOString().slice(0, 10);
      const year = hist.filter((p) => p.d >= since);
      if (live && year.length >= 5) {
        const values = year.map((p) => p.v);
        const lo = Math.min(...values);
        const hi = Math.max(...values);
        const below = hi > 0 ? (1 - live.usd / hi) * 100 : NaN;
        range.append(
          rangeBar(lo, hi, live.usd),
          el('small', 'muted', below <= 0.05 ? 'at the high' : `${below.toFixed(1)}% below high`),
        );
      } else range.textContent = '–';
      tr.append(head, price, other, day, spark(hist), range);
      return tr;
    }),
  );
}

function renderChart() {
  for (const b of $('series').querySelectorAll('button'))
    b.setAttribute('aria-pressed', String(b.dataset.series === state.series));
  for (const b of $('ranges').querySelectorAll('button'))
    b.setAttribute('aria-pressed', String(Number(b.dataset.days) === state.days));
  const from = new Date(Date.now() - state.days * DAY).toISOString().slice(0, 10);
  const points = seriesOf(state.series).filter((p) => p.d >= from);
  const ratio = state.series === 'GS';
  const label = ratio ? 'Gold/silver ratio' : `${NAME[state.series]} in USD per troy oz`;
  $('c-note').textContent =
    `${ratio ? 'Gold/silver ratio' : 'USD per troy oz'} · ${state.source === 'api' ? 'daily average' : 'the pane’s own daily points'}`;
  if (points.length < 2) {
    $('chart').replaceChildren();
    $('c-last').textContent = points.length
      ? ratio
        ? ratioText(points[0].v)
        : money(points[0].v, 'USD')
      : '–';
    $('c-change').textContent =
      state.source === 'api' ? 'Not enough history yet.' : 'The chart grows a point a day.';
    $('c-from').textContent = '';
    $('c-to').textContent = '';
    return;
  }
  const first = points[0];
  const last = points[points.length - 1];
  const values = points.map((p) => p.v);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const fmt = (v) => (ratio ? ratioText(v) : money(v, 'USD'));
  $('c-last').textContent = fmt(last.v);
  $('c-change').textContent =
    `${pct((last.v / first.v - 1) * 100)} since ${short(first.d)} · low ${fmt(lo)} · high ${fmt(hi)}`;
  $('c-from').textContent = short(first.d);
  $('c-to').textContent = short(last.d);
  const W = 400;
  const H = 150;
  const t0 = Date.parse(first.d);
  const span = Math.max(1, Date.parse(last.d) - t0);
  const pad = (hi - lo) * 0.08 || hi * 0.01 || 1;
  const x = (p) => (((Date.parse(p.d) - t0) / span) * (W - 8) + 4).toFixed(2);
  const y = (v) => (H - 6 - ((v - (lo - pad)) / (hi - lo + 2 * pad)) * (H - 12)).toFixed(2);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p)} ${y(p.v)}`).join('');
  const high = points.find((p) => p.v === hi) ?? last;
  const low = points.find((p) => p.v === lo) ?? first;
  $('chart').replaceChildren(
    svg('path', { class: 'area', d: `${d}L${x(last)} ${H}L${x(first)} ${H}Z` }),
    svg('line', { class: 'grid', x1: 0, x2: W, y1: y(hi), y2: y(hi) }),
    svg('line', { class: 'grid', x1: 0, x2: W, y1: y(lo), y2: y(lo) }),
    svg('path', { class: 'line', d }),
    svg('circle', { class: 'mark', cx: x(high), cy: y(hi), r: 2.5 }),
    svg('circle', { class: 'mark', cx: x(low), cy: y(lo), r: 2.5 }),
    svg('circle', { class: 'last', cx: x(last), cy: y(last.v), r: 4 }),
  );
  $('chart').setAttribute(
    'aria-label',
    `${label} from ${short(first.d)} to ${short(last.d)}: from ${fmt(first.v)} to ${fmt(last.v)}, low ${fmt(lo)}, high ${fmt(hi)}`,
  );
}

function renderRatios() {
  $('ratios').replaceChildren(
    ...RATIOS.map(([a, b]) => {
      const li = el('li');
      const head = el('div', 'r-head');
      const now = state.live[a] && state.live[b] ? state.live[a].value / state.live[b].value : NaN;
      const title = el('span', 'r-title');
      title.append(el('strong', '', `${NAME[a]}/${NAME[b].toLowerCase()}`));
      if (Number.isFinite(now))
        title.append(
          el(
            'small',
            'muted',
            `1 oz of ${NAME[a].toLowerCase()} buys ${ratioText(now)} oz of ${NAME[b].toLowerCase()}`,
          ),
        );
      head.append(title, el('span', 'r-now', Number.isFinite(now) ? ratioText(now) : '–'));
      li.append(head);
      const series = ratioSeries(a, b);
      if (Number.isFinite(now) && series.length >= 5) {
        const values = series.map((p) => p.v);
        const lo = Math.min(...values);
        const hi = Math.max(...values);
        const avg = values.reduce((s, v) => s + v, 0) / values.length;
        const days = Math.round((Date.now() - Date.parse(series[0].d)) / DAY);
        const row = el('div', 'r-range');
        row.append(
          el('span', 'muted small', ratioText(lo)),
          rangeBar(lo, hi, now),
          el('span', 'muted small', ratioText(hi)),
        );
        li.append(
          row,
          el(
            'span',
            'muted small',
            `Over ${days} days: low ${ratioText(lo)}, average ${ratioText(avg)}, high ${ratioText(hi)} · now ${now > avg ? 'above' : 'below'} average`,
          ),
        );
      }
      return li;
    }),
  );
}

function holdingValue(h) {
  const live = state.live[h.m];
  return live ? h.q * IN_OZ[h.u] * live.value : NaN;
}

function renderHoldings() {
  const code = currency();
  $('h-empty').hidden = state.holdings.length > 0;
  let total = 0;
  let paid = 0;
  let paidValue = 0;
  let missing = false;
  $('holdings').replaceChildren(
    ...state.holdings.map((h) => {
      const li = el('li');
      const value = holdingValue(h);
      if (Number.isFinite(value)) total += value;
      else missing = true;
      const what = el(
        'span',
        'what',
        `${h.q.toLocaleString('en', { maximumFractionDigits: 3 })} ${h.u === 'oz' ? 'troy oz' : h.u} ${NAME[h.m].toLowerCase()}`,
      );
      if (h.n) what.append(el('small', '', h.n));
      const val = el('span', 'num strong', Number.isFinite(value) ? money(value, code) : '–');
      const gain = el('span', 'num small');
      if (h.paid && Number.isFinite(value)) {
        paid += h.paid;
        paidValue += value;
        const diff = value - h.paid;
        gain.textContent = `${diff >= 0 ? '+' : '−'}${money(Math.abs(diff), code)}`;
        gain.classList.add(diff >= 0 ? 'up' : 'down');
      }
      const remove = el('button', 'remove', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove ${what.textContent}`);
      remove.addEventListener('click', () => {
        state.holdings = state.holdings.filter((x) => x.id !== h.id);
        saveHoldings();
      });
      li.append(what, val, gain, remove);
      return li;
    }),
  );
  $('h-total').textContent = state.holdings.length ? money(total, code) : '–';
  const diff = paidValue - paid;
  $('h-gain').textContent = !state.holdings.length
    ? ''
    : missing
      ? 'Some prices are missing.'
      : paid > 0
        ? `worth now · ${diff >= 0 ? 'up' : 'down'} ${money(Math.abs(diff), code)} (${pct((diff / paid) * 100)}) on what you paid`
        : 'worth now at spot';
}

function render() {
  for (const tab of document.querySelectorAll('[role="tab"]')) {
    const on = /** @type {HTMLElement} */ (tab).dataset.tab === state.tab;
    tab.setAttribute('aria-selected', String(on));
    $(`panel-${/** @type {HTMLElement} */ (tab).dataset.tab}`).hidden = !on;
  }
  const u = unit();
  $('unit').textContent = `${currency()} per ${u.short}`;
  if (state.tab === 'prices') renderPrices();
  if (state.tab === 'chart') renderChart();
  if (state.tab === 'ratios') renderRatios();
  if (state.tab === 'holdings') renderHoldings();
  $('status').textContent = [state.liveNote, state.note].filter(Boolean).join(' ');
}

function saveHoldings() {
  render();
  dash.storage.set('holdings', state.holdings).catch((err) => {
    $('status').textContent = `Could not save (${err?.code ?? 'storage error'}).`;
  });
}

/* ---------- loading ---------- */

async function load() {
  const code = currency();
  let failure = '';
  /** @type {Record<string, { value: number, usd: number, at: number }>} */
  const live = {};
  for (const [symbol] of METALS) {
    try {
      live[symbol] = await livePrice(symbol, code);
    } catch (err) {
      dash.log('gold-api.com price failed:', err?.code ?? err);
      failure = err?.code ? errorText(err.code) : `${err?.message ?? 'No price'}.`;
    }
  }
  state.live = live;
  if (Object.keys(live).length) await recordSample();
  await loadHistory();
  buildHistory();
  const times = Object.values(live)
    .map((q) => q.at)
    .filter(Number.isFinite);
  $('updated').textContent = Object.keys(live).length
    ? `Updated ${times.length ? ago(Math.max(...times)) : 'just now'}`
    : failure || 'No prices';
  state.liveNote = failure && Object.keys(live).length < METALS.length ? failure : '';
  render();
}

function cleanHoldings(list) {
  return (Array.isArray(list) ? list : [])
    .filter((h) => h && NAME[h.m] && IN_OZ[h.u] && Number(h.q) > 0)
    .map((h) => ({
      id: String(h.id ?? Math.random().toString(36).slice(2)),
      m: String(h.m),
      q: Number(h.q),
      u: String(h.u),
      paid: Number(h.paid) > 0 ? Number(h.paid) : null,
      n: String(h.n ?? '').slice(0, 40),
    }));
}

for (const tab of document.querySelectorAll('[role="tab"]'))
  tab.addEventListener('click', () => {
    state.tab = /** @type {HTMLElement} */ (tab).dataset.tab ?? 'prices';
    render();
  });

for (const b of $('series').querySelectorAll('button'))
  b.addEventListener('click', () => {
    state.series = b.dataset.series;
    renderChart();
  });

for (const b of $('ranges').querySelectorAll('button'))
  b.addEventListener('click', () => {
    state.days = Number(b.dataset.days);
    renderChart();
  });

$('add').addEventListener('submit', (event) => {
  event.preventDefault();
  const q = Number($('h-qty').value);
  if (!Number.isFinite(q) || q <= 0) return;
  if (state.holdings.length >= 40) {
    $('status').textContent = 'Up to 40 holdings.';
    return;
  }
  const paid = Number($('h-paid').value);
  state.holdings.push({
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    m: $('h-metal').value,
    q,
    u: $('h-unit').value,
    paid: Number.isFinite(paid) && paid > 0 ? paid : null,
    n: $('h-note').value.trim().slice(0, 40),
  });
  $('h-qty').value = '';
  $('h-paid').value = '';
  $('h-note').value = '';
  saveHoldings();
});

async function start() {
  state.days = RANGES[String(dash.props.range ?? '')] ?? 92;
  try {
    state.holdings = cleanHoldings(await dash.storage.get('holdings'));
    /** @type {any} */
    const own = await dash.storage.get('own');
    for (const [symbol] of METALS)
      state.own[symbol] = (Array.isArray(own?.[symbol]) ? own[symbol] : [])
        .filter((p) => Array.isArray(p) && /^\d{4}-\d{2}-\d{2}$/u.test(String(p[0])))
        .map((p) => /** @type {[string, number]} */ ([String(p[0]), Number(p[1])]))
        .filter((p) => Number.isFinite(p[1]) && p[1] > 0);
    for (const [symbol] of METALS) {
      /** @type {any} */
      const cached = await dash.storage.get(`hist-${symbol}`);
      const points = cleanPoints(cached?.points);
      if (points.length) state.cache[symbol] = { at: Number(cached.at) || 0, points };
    }
  } catch (err) {
    dash.log('storage read failed:', err?.code ?? err);
  }
  render();
  dash.refresh(900, load);
}

dash.onProps(() => {
  state.days = RANGES[String(dash.props.range ?? '')] ?? state.days;
  void load();
});
void start();
