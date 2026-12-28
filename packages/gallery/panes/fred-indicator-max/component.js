// Several FRED series at once: hourly, 11 years of observations per series (one call each); daily,
// each series' title, units and frequency (kept in dash.storage). Tiles show the latest value,
// the change from a year earlier and a sparkline; the picked series gets a large chart.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const API = 'https://api.stlouisfed.org/fred';
const KEY = '&api_key={{secrets.FRED_KEY}}&file_type=json';
const SVG = 'http://www.w3.org/2000/svg';
const DAY_MS = 86_400_000;
const YEARS = { '1Y': 1, '5Y': 5, '10Y': 10 };

/** @type {string[]} */
let ids = [];
let range = '5Y';
let mode = 'Level';
let selected = '';
/** @type {Map<string, { meta: any, points: [number, number][], error?: string }>} */
const data = new Map();

const iso = (t) => new Date(t).toISOString().slice(0, 10);
const ms = (d) => new Date(`${d}T00:00:00Z`).getTime();

function fmt(v) {
  if (!Number.isFinite(v)) return '–';
  const abs = Math.abs(v);
  const digits = abs >= 1000 ? 0 : abs >= 100 ? 1 : abs >= 10 ? 2 : 3;
  return v.toLocaleString('en-US', { maximumFractionDigits: digits });
}

const isPercent = (meta) => /percent/i.test(String(meta?.units ?? ''));

/** For each point, the change from the point closest to a year earlier (points or per cent). */
function yearOnYear(points, percent) {
  const out = [];
  let j = 0;
  for (const [t, v] of points) {
    const target = t - 365 * DAY_MS;
    while (
      j + 1 < points.length &&
      Math.abs(points[j + 1][0] - target) <= Math.abs(points[j][0] - target)
    )
      j++;
    const [tj, vj] = points[j];
    if (Math.abs(tj - target) > 45 * DAY_MS || tj >= t) continue;
    const d = percent ? v - vj : vj !== 0 ? ((v - vj) / Math.abs(vj)) * 100 : NaN;
    if (Number.isFinite(d)) out.push(/** @type {[number, number]} */ ([t, d]));
  }
  return out;
}

function signed(v, unit) {
  if (!Number.isFinite(v)) return '–';
  return `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(Math.abs(v) >= 10 ? 1 : 2)}${unit}`;
}

function dateLabel(t, freq) {
  const d = new Date(t);
  const f = String(freq ?? 'M').charAt(0);
  if (f === 'A') return String(d.getUTCFullYear());
  if (f === 'Q') return `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}`;
  if (f === 'M' || f === 'S')
    return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
  return d.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function path(points, w, h, lo, hi) {
  const x0 = points[0][0];
  const x1 = points.at(-1)[0];
  const x = (t) => ((t - x0) / (x1 - x0 || 1)) * w;
  const y = (v) => h - ((v - lo) / (hi - lo || 1)) * h;
  return {
    d: points.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(''),
    y,
  };
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

async function call(p) {
  const res = await dash.fetch(`${API}${p}${KEY}`, { cache: 3600 });
  /** @type {any} */
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const why = typeof body?.error_message === 'string' ? body.error_message.trim() : '';
    throw Object.assign(new Error(why || `FRED answered ${res.status}`), { status: res.status });
  }
  return body;
}

async function meta(id) {
  const key = `meta:${id}`;
  /** @type {any} */
  const saved = await dash.storage.get(key).catch(() => undefined);
  const today = iso(Date.now());
  if (saved?.at === today && saved.s) return saved.s;
  const body = await call(`/series?series_id=${encodeURIComponent(id)}`);
  const s = Array.isArray(body?.seriess) ? body.seriess[0] : null;
  if (s) await dash.storage.set(key, { at: today, s });
  return s ?? saved?.s ?? null;
}

async function loadOne(id) {
  try {
    const m = await meta(id);
    const start = iso(Date.now() - 11 * 366 * DAY_MS);
    const body = await call(
      `/series/observations?series_id=${encodeURIComponent(id)}&sort_order=asc&observation_start=${start}&units=lin`,
    );
    /** @type {[number, number][]} */
    const points = (Array.isArray(body?.observations) ? body.observations : [])
      .map((o) => /** @type {[number, number]} */ ([ms(String(o.date)), Number(o.value)]))
      .filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    data.set(id, { meta: m, points });
  } catch (err) {
    data.set(id, { meta: null, points: [], error: errorText(err) });
  }
}

function errorText(err) {
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your FRED API key in the pane settings';
  if (err.code === 'RATE_LIMITED' || err.code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (err.code === 'PROXY_TIMEOUT') return 'FRED took too long — trying again soon';
  if (err.code) return `FRED call failed (${err.code})`;
  return err.message || 'Could not read the series';
}

function drawTiles() {
  $('tiles').replaceChildren(
    ...ids.map((id) => {
      const d = data.get(id);
      const pts = d?.points ?? [];
      const last = pts.at(-1);
      const percent = isPercent(d?.meta);
      const yoy = yearOnYear(pts.slice(-800), percent).at(-1);
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(id === selected));
      button.title = d?.error ?? d?.meta?.title ?? id;
      button.append(
        el('span', 'name', d?.meta?.title ?? id),
        el('span', 'id', id),
        el('span', 'val', last ? `${fmt(last[1])}${percent ? '%' : ''}` : '–'),
        el(
          'span',
          'yoy',
          d?.error
            ? 'Error'
            : yoy && last && yoy[0] === last[0]
              ? `${signed(yoy[1], percent ? ' pt' : '%')} y/y`
              : '',
        ),
      );
      const spark = pts.filter((p) => last && p[0] >= last[0] - 2 * 365 * DAY_MS);
      const svg = svgEl('svg', {
        viewBox: '0 0 100 22',
        preserveAspectRatio: 'none',
        'aria-hidden': 'true',
      });
      if (spark.length > 1) {
        const vals = spark.map((p) => p[1]);
        const { d: line } = path(spark, 100, 20, Math.min(...vals), Math.max(...vals));
        svg.append(svgEl('path', { class: 'spark', d: line, transform: 'translate(0 1)' }));
      }
      button.append(svg);
      button.addEventListener('click', () => {
        selected = id;
        void dash.storage.set('selected', id);
        drawTiles();
        drawChart();
      });
      const li = el('li');
      li.append(button);
      return li;
    }),
  );
}

function drawChart() {
  for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('button[data-range]')
  ))
    b.setAttribute('aria-pressed', String(b.dataset.range === range));
  for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('button[data-mode]')
  ))
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  const d = data.get(selected);
  const svg = $('chart');
  const m = d?.meta;
  const percent = isPercent(m);
  $('title').textContent = m?.title ?? selected ?? '–';
  $('meta').textContent = m
    ? [selected, m.units, m.frequency, m.seasonal_adjustment_short].filter(Boolean).join(' · ')
    : (d?.error ?? selected);
  const all = d?.points ?? [];
  const series = mode === 'Level' ? all : yearOnYear(all, percent);
  const last = series.at(-1);
  const pts = last
    ? series.filter((p) => p[0] >= last[0] - (YEARS[range] ?? 5) * 365.25 * DAY_MS)
    : [];
  if (pts.length < 2) {
    svg.replaceChildren();
    for (const id of ['hi', 'lo', 'from', 'to', 'perf']) $(id).textContent = '';
    if (d && !d.error) $('perf').textContent = 'Not enough data for this view';
    return;
  }
  const vals = pts.map((p) => p[1]);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (mode !== 'Level') {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  const pad = (hi - lo) * 0.06 || 1;
  const { d: line, y } = path(pts, 400, 160, lo - pad, hi + pad);
  const nodes = [
    svgEl('path', { class: 'area', d: `${line}L400,160L0,160Z` }),
    svgEl('path', { class: 'line', d: line }),
  ];
  if (mode !== 'Level')
    nodes.push(
      svgEl('line', { class: 'zero', x1: 0, x2: 400, y1: y(0).toFixed(1), y2: y(0).toFixed(1) }),
    );
  svg.replaceChildren(...nodes);
  svg.setAttribute(
    'aria-label',
    `${m?.title ?? selected}, ${mode === 'Level' ? 'level' : 'change from a year earlier'}, last ${range}`,
  );
  const unit = mode === 'Level' ? (percent ? '%' : '') : percent ? ' pt' : '%';
  $('hi').textContent = `${fmt(hi)}${unit}`;
  $('lo').textContent = `${fmt(lo)}${unit}`;
  const freq = m?.frequency_short;
  $('from').textContent = dateLabel(pts[0][0], freq);
  $('to').textContent = dateLabel(pts.at(-1)[0], freq);
  $('perf').textContent =
    mode === 'Level'
      ? `Latest ${fmt(pts.at(-1)[1])}${unit} · ${signed(pts.at(-1)[1] - pts[0][1], percent ? ' pt' : '')} over ${range}`
      : `Latest ${signed(pts.at(-1)[1], unit)} from a year earlier`;
}

async function load() {
  if (ids.length === 0) {
    drawTiles();
    drawChart();
    say('Add FRED series IDs in settings, such as CPIAUCSL', true);
    return;
  }
  const asked = ids.slice();
  await Promise.all(asked.map(loadOne));
  if (asked.join() !== ids.join()) return;
  for (const id of [...data.keys()]) if (!ids.includes(id)) data.delete(id);
  if (!ids.includes(selected)) selected = ids[0];
  drawTiles();
  drawChart();
  const failed = ids.map((id) => data.get(id)).find((d) => d?.error);
  const now = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (failed) say(failed.error ?? 'Some series could not be read', true);
  else say(`Updated ${now} · Federal Reserve Bank of St. Louis (FRED)`);
}

function setProps(props) {
  const list = Array.isArray(props.series) ? props.series : [];
  ids = [...new Set(list.map((s) => String(s).trim().toUpperCase()).filter(Boolean))].slice(0, 8);
  range = String(props.range) in YEARS ? String(props.range) : '5Y';
  mode = props.mode === 'Year-on-year' ? 'Year-on-year' : 'Level';
}

for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('button[data-range]')
))
  b.addEventListener('click', () => {
    range = b.dataset.range;
    drawChart();
  });
for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('button[data-mode]')
))
  b.addEventListener('click', () => {
    mode = b.dataset.mode;
    drawChart();
  });

setProps(dash.props);
void dash.storage
  .get('selected')
  .catch(() => undefined)
  .then((saved) => {
    if (typeof saved === 'string') selected = saved;
    dash.refresh(3600, load);
  });
dash.onProps((props) => {
  setProps(props);
  void load();
});
