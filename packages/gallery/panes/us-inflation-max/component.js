// Twice a day asks the BLS Public Data API (with your key) for 19 CPI-U series over the chosen years.
// Draws 12-month inflation for all items against one category, and ranks 17 categories by their
// 12-month rate; picking a category charts it.
const API = 'https://api.bls.gov/publicAPI/v2/timeseries/data/';
const SVG = 'http://www.w3.org/2000/svg';
const HEADLINE = 'CUUR0000SA0';
const ADJUSTED = 'CUSR0000SA0';
const CATEGORIES = [
  ['CUUR0000SA0L1E', 'Core'],
  ['CUUR0000SAF1', 'Food'],
  ['CUUR0000SAF11', 'Groceries'],
  ['CUUR0000SEFV', 'Eating out'],
  ['CUUR0000SA0E', 'Energy'],
  ['CUUR0000SETB01', 'Gasoline'],
  ['CUUR0000SEHF01', 'Electricity'],
  ['CUUR0000SEHF02', 'Piped gas'],
  ['CUUR0000SAH1', 'Shelter'],
  ['CUUR0000SEHA', 'Rent'],
  ['CUUR0000SEHC', 'Owners’ equivalent rent'],
  ['CUUR0000SETA01', 'New vehicles'],
  ['CUUR0000SETA02', 'Used cars and trucks'],
  ['CUUR0000SAS4', 'Transportation services'],
  ['CUUR0000SAM', 'Medical care'],
  ['CUUR0000SAA', 'Apparel'],
  ['CUUR0000SAR', 'Recreation'],
];
const DISCLAIMER =
  'BLS.gov cannot vouch for the data or analyses derived from these data after the data have been retrieved from BLS.gov.';
const $ = (id) => /** @type {any} */ (document.getElementById(id));

let years = 5;
let picked = 'Core';
/** @type {Map<string, Map<string, number>>} */
let series = new Map();
let latest = '';

/** Months BLS did not publish ("-") that were filled in from the months either side. */
const filled = new Set();

/** Index values by month key "2026-10". A lone unpublished month gets the geometric mean of its neighbours. */
function byMonth(/** @type {any[]} */ data) {
  /** @type {Map<string, number>} */
  const map = new Map();
  for (const row of data) {
    const m = /^M(0[1-9]|1[0-2])$/u.exec(String(row?.period ?? ''));
    const v = Number.parseFloat(String(row?.value ?? ''));
    if (m && Number.isFinite(v)) map.set(`${row.year}-${m[1]}`, v);
  }
  for (const row of data) {
    const m = /^M(0[1-9]|1[0-2])$/u.exec(String(row?.period ?? ''));
    const key = m ? `${row.year}-${m[1]}` : '';
    const before = map.get(shift(key, -1));
    const after = map.get(shift(key, 1));
    if (m && !map.has(key) && before !== undefined && after !== undefined) {
      map.set(key, Math.sqrt(before * after));
      filled.add(key);
    }
  }
  return map;
}

function shift(key, months) {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function change(map, key, months) {
  const now = map?.get(key);
  const then = map?.get(shift(key, -months));
  return now !== undefined && then !== undefined && then > 0 ? (now / then - 1) * 100 : NaN;
}

const pct = (v, sign = false) =>
  Number.isFinite(v)
    ? `${v < 0 ? '−' : sign && v > 0 ? '+' : ''}${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`
    : '–';

const monthName = (key, long = true) =>
  new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-US', {
    month: long ? 'long' : 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(name, attrs, text) {
  const node = /** @type {SVGElement} */ (document.createElementNS(SVG, name));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').title = DISCLAIMER;
  $('note').classList.toggle('error', error);
}

function dashText(code) {
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your BLS API key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'BLS took too long — trying again soon';
  return `BLS call failed (${code})`;
}

const idOf = (name) => CATEGORIES.find(([, n]) => n === name)?.[0] ?? CATEGORIES[0][0];

function drawChart() {
  const chart = $('chart');
  const box = $('plot').getBoundingClientRect();
  const W = Math.max(200, Math.round(box.width) || 420);
  const H = Math.max(80, Math.round(box.height) || 180);
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  if (!latest) return chart.replaceChildren();
  const months = [];
  for (let i = years * 12 - 1; i >= 0; i -= 1) months.push(shift(latest, -i));
  const all = series.get(HEADLINE);
  const other = series.get(idOf(picked));
  const rows = months.map((m) => ({ m, a: change(all, m, 12), b: change(other, m, 12) }));
  const values = rows.flatMap((r) => [r.a, r.b]).filter(Number.isFinite);
  if (values.length < 2) {
    chart.replaceChildren(svg('text', { x: 8, y: 20, class: 'axis' }, 'Not enough months yet'));
    return;
  }
  const lo = Math.floor(Math.min(0, ...values));
  const hi = Math.ceil(Math.max(3, ...values));
  const step = hi - lo > 24 ? 10 : hi - lo > 12 ? 4 : hi - lo > 6 ? 2 : 1;
  const L = 30;
  const B = 16;
  const x = (i) => L + (i / (rows.length - 1)) * (W - L - 6);
  const y = (v) => 4 + (1 - (v - lo) / (hi - lo)) * (H - B - 8);
  const parts = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    parts.push(svg('line', { class: 'grid', x1: L, x2: W, y1: y(v), y2: y(v) }));
    parts.push(svg('text', { class: 'axis', x: L - 4, y: y(v) + 3, 'text-anchor': 'end' }, `${v}`));
  }
  rows.forEach((r, i) => {
    if (r.m.endsWith('-01') && i < rows.length - 3)
      parts.push(svg('text', { class: 'axis', x: x(i), y: H - 3 }, r.m.slice(0, 4)));
  });
  parts.push(svg('line', { class: 'target', x1: L, x2: W, y1: y(2), y2: y(2) }));
  const path = (key) => {
    let d = '';
    let pen = 'M';
    rows.forEach((r, i) => {
      if (!Number.isFinite(r[key])) {
        pen = 'M';
        return;
      }
      d += `${pen}${x(i).toFixed(1)},${y(r[key]).toFixed(1)}`;
      pen = 'L';
    });
    return d;
  };
  parts.push(svg('path', { class: 'line-other', d: path('b') }));
  parts.push(svg('path', { class: 'line-headline', d: path('a') }));
  const end = rows.at(-1);
  if (end && Number.isFinite(end.a))
    parts.push(svg('circle', { class: 'dot', cx: x(rows.length - 1), cy: y(end.a), r: 4 }));
  chart.replaceChildren(...parts);
  chart.setAttribute(
    'aria-label',
    `12-month inflation for all items and ${picked} from ${monthName(months[0])} to ${monthName(latest)}`,
  );
}

function showCategories() {
  const rows = CATEGORIES.map(([id, name]) => {
    const map = series.get(id);
    return { name, now: change(map, latest, 12), before: change(map, shift(latest, -1), 12) };
  }).sort(
    (a, b) => (Number.isFinite(b.now) ? b.now : -1e9) - (Number.isFinite(a.now) ? a.now : -1e9),
  );
  const scale = Math.max(1, ...rows.map((r) => (Number.isFinite(r.now) ? Math.abs(r.now) : 0)));
  $('cats').replaceChildren(
    ...rows.map((r) => {
      const li = el('li');
      const row = /** @type {HTMLButtonElement} */ (el('button', 'row'));
      row.type = 'button';
      row.classList.toggle('on', r.name === picked);
      row.setAttribute('aria-pressed', String(r.name === picked));
      const track = el('span', 'track');
      const fill = el('span', `fill${r.now < 0 ? ' neg' : ''}`);
      fill.style.width = `${Number.isFinite(r.now) ? Math.min(100, (Math.abs(r.now) / scale) * 100) : 0}%`;
      track.append(fill);
      const val = el('span', 'val', pct(r.now));
      const move = Math.round((r.now - r.before) * 10) / 10;
      if (Number.isFinite(move))
        val.append(
          el(
            'small',
            '',
            `${move > 0 ? '▲ ' : move < 0 ? '▼ ' : ''}${Math.abs(move).toFixed(1)} pt`,
          ),
        );
      row.title = `${r.name}: ${pct(r.now)} over 12 months; the change in that rate since the month before`;
      row.append(el('span', 'name', r.name), track, val);
      row.addEventListener('click', () => {
        picked = r.name;
        $('otherName').textContent = picked;
        showCategories();
        drawChart();
      });
      li.append(row);
      return li;
    }),
  );
}

async function load() {
  const asked = years;
  const year = new Date().getUTCFullYear();
  const body = JSON.stringify({
    seriesid: [HEADLINE, ADJUSTED, ...CATEGORIES.map(([id]) => id)],
    startyear: String(year - years - 1),
    endyear: String(year),
    registrationkey: '{{secrets.BLS_KEY}}',
  });
  try {
    const res = await dash.fetch(API, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    if (asked !== years) return;
    if (!res.ok) return say(`BLS answered ${res.status} — trying again later`, true);
    /** @type {any} */
    const answer = await res.json();
    if (answer?.status !== 'REQUEST_SUCCEEDED') {
      const why = Array.isArray(answer?.message) ? String(answer.message[0] ?? '') : '';
      return say(`BLS: ${why.slice(0, 120) || 'request not processed'}`, true);
    }
    filled.clear();
    series = new Map();
    for (const s of answer.Results?.series ?? [])
      series.set(String(s.seriesID), byMonth(Array.isArray(s.data) ? s.data : []));
    latest = [...(series.get(HEADLINE)?.keys() ?? [])].sort().at(-1) ?? '';
    if (!latest) {
      $('rate').textContent = '–';
      $('month').textContent = 'No figures yet';
      return say(DISCLAIMER);
    }
    $('rate').textContent = pct(change(series.get(HEADLINE), latest, 12));
    $('month').textContent = `12 months to ${monthName(latest)}`;
    $('monthly').textContent = pct(change(series.get(ADJUSTED), latest, 1), true);
    $('core').textContent = pct(change(series.get(CATEGORIES[0][0]), latest, 12));
    showCategories();
    drawChart();
    const today = new Date().toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const gaps = [...filled].sort().map((k) => monthName(k, false));
    const gapNote = gaps.length
      ? ` ${[...new Set(gaps)].join(', ')} not published; filled in from the months either side.`
      : '';
    say(`Source: BLS.gov, retrieved ${today}.${gapNote} ${DISCLAIMER}`);
  } catch (err) {
    if (asked !== years) return;
    say(err.code ? dashText(err.code) : 'Could not read BLS', true);
  }
}

function setProps(props) {
  years = Number.parseInt(String(props.years ?? '5'), 10) || 5;
  const compare = String(props.compare ?? 'Core');
  picked = CATEGORIES.some(([, n]) => n === compare) ? compare : 'Core';
  $('otherName').textContent = picked;
}

setProps(dash.props);
dash.onResize(() => drawChart());
dash.refresh(43200, load);
dash.onProps((props) => {
  setProps(props);
  load();
});
