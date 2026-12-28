// Every 2 minutes, one call to the metrics API returns requests/s, errors/s and p95 latency for a
// service. A day of answers is kept in dash.storage, drawn as a chart with a threshold line, and
// read point by point with the pointer or the arrow keys.
const API = 'https://api.example.com/metrics/rps';
const STEP = 120_000; // ms between calls
const KEEP = 720; // 24 hours of points
const pane = document.getElementById('pane');
const svg = document.getElementById('chart');
const line = document.getElementById('line');
const area = document.getElementById('area');
const limit = document.getElementById('limit');
const cursor = document.getElementById('cursor');
const readout = document.getElementById('readout');
const stats = document.getElementById('stats');
const badge = document.getElementById('badge');
const note = document.getElementById('note');
const cards = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-series]')]);
const windows = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-window]')]);

const SERIES = {
  rps: { name: 'Requests per second', short: 'req/s', col: 1 },
  errors: { name: 'Errors per second', short: 'errors/s', col: 2 },
  p95: { name: 'p95 latency', short: 'p95', col: 3 },
};
const WATCH = {
  'Requests per second': 'rps',
  'Errors per second': 'errors',
  'p95 latency (ms)': 'p95',
};
const WINDOW = { '1 hour': 1, '6 hours': 6, '24 hours': 24 };

/** @type {number[][]} [time ms, rps, errors, p95]; a missing value is null */
let points = [];
let service = 'api';
let selected = 'rps';
let watch = 'p95';
let threshold = 500;
let hours = 6;
let at = -1; // index into the shown points for the readout, or -1
let shown = [];

function readProps(props) {
  service =
    String(props.service ?? 'api')
      .trim()
      .slice(0, 40) || 'api';
  watch = WATCH[String(props.watch)] ?? 'p95';
  const t = Number(props.threshold);
  threshold = Number.isFinite(t) && t > 0 ? t : 0;
  hours = WINDOW[String(props.window)] ?? 6;
  document.getElementById('title').textContent = `Service health · ${service}`;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function fmt(key, v) {
  if (v === null || v === undefined) return '–';
  if (key === 'p95') return `${String(Math.round(v))} ms`;
  if (key === 'errors') return v < 1 ? v.toFixed(2) : v.toFixed(1);
  return v < 10 ? v.toFixed(1) : String(Math.round(v));
}

const clock = (ms) =>
  new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(ms);

// Stored as offsets in minutes before the last point, so a day fits well under 64 KB.
async function restore() {
  points = [];
  try {
    /** @type {any} */
    const saved = await dash.storage.get(`h:${service}`);
    const end = Date.parse(String(saved?.end ?? ''));
    if (Number.isFinite(end) && Array.isArray(saved.points))
      for (const p of saved.points)
        if (Array.isArray(p) && Number.isFinite(p[0]))
          points.push([end - p[0] * 60000, num(p[1]), num(p[2]), num(p[3])]);
  } catch {
    // nothing stored yet
  }
  prune();
}

function prune() {
  const from = Date.now() - 24 * 3600_000;
  points = points.filter((p) => p[0] >= from).slice(-KEEP);
}

async function save() {
  const last = points[points.length - 1];
  if (last === undefined) return;
  const round = (v) => (v === null ? null : Math.round(v * 100) / 100);
  const value = {
    end: new Date(last[0]).toISOString(),
    points: points.map((p) => [
      Math.round((last[0] - p[0]) / 6000) / 10,
      round(p[1]),
      round(p[2]),
      round(p[3]),
    ]),
  };
  while (JSON.stringify(value).length > 60_000) value.points.shift();
  try {
    await dash.storage.set(`h:${service}`, value);
  } catch (err) {
    dash.log('could not keep the history:', err?.code ?? err);
  }
}

async function load() {
  const asked = service;
  try {
    const res = await dash.fetch(`${API}?service=${encodeURIComponent(asked)}&with=errors,p95`, {
      headers: { authorization: 'Bearer {{secrets.METRICS_TOKEN}}' },
    });
    if (!res.ok) {
      note.textContent = `The metrics API answered ${String(res.status)}${res.status === 401 ? ' — check the token' : ''}.`;
      return;
    }
    /** @type {any} */
    const data = await res.json();
    if (asked !== service) return;
    points.push([Date.now(), num(data.value), num(data.errors), num(data.p95)]);
    prune();
    note.textContent = `Updated ${clock(Date.now())} · every 2 minutes`;
    draw();
    await save();
  } catch (err) {
    // A DashError, such as PROXY_TIMEOUT: keep the chart we have and try again next time.
    note.textContent = `Couldn't reach the metrics API (${String(err?.code ?? 'error')}).`;
  }
}

/** Path through the points, broken where calls were missed (the pane was hidden). */
function path(list, col, x, y, closed) {
  let d = '';
  let prev = null;
  let first = null;
  let lastX = 0;
  for (const p of list) {
    const v = p[col];
    if (v === null) continue;
    const px = x(p[0]).toFixed(1);
    const py = y(v).toFixed(1);
    const gap = prev === null || p[0] - prev > STEP * 3;
    if (gap && closed && first !== null) d += ` L${lastX} 120 L${first} 120 Z`;
    if (gap) first = px;
    d += `${gap ? ' M' : ' L'}${px} ${py}`;
    lastX = Number(px);
    prev = p[0];
  }
  if (closed && first !== null) d += ` L${lastX} 120 L${first} 120 Z`;
  return d.trim();
}

function draw() {
  const now = Date.now();
  const from = now - hours * 3600_000;
  shown = points.filter((p) => p[0] >= from);
  if (at >= shown.length) at = shown.length - 1;
  const last = points[points.length - 1];

  for (const [key, s] of Object.entries(SERIES)) {
    const card = cards.find((c) => c.dataset.series === key);
    card.setAttribute('aria-pressed', String(key === selected));
    const v = last?.[s.col] ?? null;
    card.querySelector('[data-now]').textContent = fmt(key, v);
    card.toggleAttribute(
      'data-over',
      key === watch && threshold > 0 && v !== null && v > threshold,
    );
    const vals = shown.map((p) => p[s.col]).filter((x) => x !== null);
    const top = Math.max(...vals, 1e-9);
    card.querySelector('[data-spark]').setAttribute(
      'd',
      path(
        shown,
        s.col,
        (t) => ((t - from) / (now - from)) * 100,
        (v) => 22 - (v / top) * 20,
        false,
      ),
    );
  }
  for (const b of windows)
    b.setAttribute('aria-pressed', String(Number(b.dataset.window) === hours));

  const s = SERIES[selected];
  const vals = shown.map((p) => p[s.col]).filter((x) => x !== null);
  const limited = selected === watch && threshold > 0;
  const top = Math.max(...vals, limited ? threshold : 0, 1e-9) * 1.1;
  const x = (t) => ((t - from) / (now - from)) * 400;
  const y = (v) => 118 - (v / top) * 110;
  line.setAttribute('d', path(shown, s.col, x, y, false));
  area.setAttribute('d', path(shown, s.col, x, y, true));
  limit.setAttribute('visibility', limited ? 'visible' : 'hidden');
  if (limited) {
    limit.setAttribute('y1', y(threshold).toFixed(1));
    limit.setAttribute('y2', y(threshold).toFixed(1));
  }

  const lastWatch = last?.[SERIES[watch].col] ?? null;
  const over = threshold > 0 && lastWatch !== null && lastWatch > threshold;
  pane.dataset.state = over ? 'over' : 'ok';
  badge.hidden = !over;
  badge.textContent = over ? `Over · ${fmt(watch, lastWatch)} > ${fmt(watch, threshold)}` : '';

  if (vals.length === 0) {
    stats.textContent = points.length === 0 ? 'Waiting for the first answer…' : 'No data here';
  } else {
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    stats.textContent = `min ${fmt(selected, min)} · avg ${fmt(selected, avg)} · max ${fmt(selected, max)}`;
  }
  svg.setAttribute(
    'aria-label',
    `${s.name} over the last ${String(hours)} h${vals.length ? `: now ${fmt(selected, last?.[s.col] ?? null)}, max ${fmt(selected, Math.max(...vals))}` : ''}${limited ? `, threshold ${fmt(selected, threshold)}` : ''}. Use the arrow keys to read points.`,
  );
  point(x);
}

function point(x = (t) => ((t - (Date.now() - hours * 3600_000)) / (hours * 3600_000)) * 400) {
  const p = shown[at];
  if (p === undefined) {
    cursor.setAttribute('visibility', 'hidden');
    readout.textContent = '';
    return;
  }
  const px = x(p[0]).toFixed(1);
  cursor.setAttribute('x1', px);
  cursor.setAttribute('x2', px);
  cursor.setAttribute('visibility', 'visible');
  const parts = Object.entries(SERIES).map(([key, s]) => `${s.short} ${fmt(key, p[s.col])}`);
  readout.textContent = `${clock(p[0])} · ${parts.join(' · ')}`;
}

svg.addEventListener('pointermove', (e) => {
  if (shown.length === 0) return;
  const box = svg.getBoundingClientRect();
  if (box.width <= 0) return;
  const t = Date.now() - hours * 3600_000 + ((e.clientX - box.left) / box.width) * hours * 3600_000;
  let best = 0;
  shown.forEach((p, i) => {
    if (Math.abs(p[0] - t) < Math.abs(shown[best][0] - t)) best = i;
  });
  at = best;
  point();
});
svg.addEventListener('pointerleave', () => {
  at = -1;
  point();
});
svg.addEventListener('blur', () => {
  at = -1;
  point();
});
svg.addEventListener('keydown', (e) => {
  if (shown.length === 0) return;
  const keys = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity };
  if (e.key === 'Escape') at = -1;
  else if (e.key in keys) {
    const base = at < 0 ? shown.length - 1 : at;
    at = Math.min(Math.max(base + keys[e.key], 0), shown.length - 1);
  } else return;
  e.preventDefault();
  point();
});

for (const card of cards)
  card.addEventListener('click', () => {
    selected = card.dataset.series ?? 'rps';
    draw();
  });
for (const b of windows)
  b.addEventListener('click', () => {
    hours = Number(b.dataset.window) || 6;
    at = -1;
    draw();
  });

async function start() {
  readProps(dash.props);
  selected = watch;
  await restore();
  draw();
  dash.refresh(120, load);
}

dash.onProps(async (props) => {
  const before = service;
  readProps(props);
  if (service !== before) {
    await restore();
    draw();
    void load();
  } else draw();
});

void start();
