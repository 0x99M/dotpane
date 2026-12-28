// Shows a package's jsDelivr traffic per day (hits or bandwidth), its top versions and the most
// requested files of a chosen version. jsDelivr updates daily; it asks every 6 hours, cached 1 hour.
const NPM = /^(@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/iu;
const GH = /^[a-z0-9-]+\/[a-z0-9._-]+$/iu;
const SVG = 'http://www.w3.org/2000/svg';
const PERIODS = {
  'Last week': 'week',
  'Last month': 'month',
  'Last quarter': 'quarter',
  'Last year': 'year',
};
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');
const short = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const chart = document.getElementById('chart');
const note = document.getElementById('note');

/** @typedef {{ total: number, rank?: number | null, dates?: Record<string, number>, prev?: { total: number } }} Series */
/** @type {{ base: string, periodLabel: string, period: string, stats: { hits?: Series, bandwidth?: Series } | null, versions: { version: string, hits: Series, bandwidth: Series }[], picked: string, files: Map<string, { name: string, hits: Series, bandwidth: Series }[]> }} */
const state = {
  base: '',
  periodLabel: 'Last month',
  period: 'month',
  stats: null,
  versions: [],
  picked: '',
  files: new Map(),
};
let measure = 'hits';

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'jsDelivr took too long to answer';
    default:
      return err?.code
        ? `Could not reach jsDelivr (${err.code})`
        : 'Could not read jsDelivr’s answer';
  }
}

function bytes(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let v = Number(n) || 0;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

const show = (n) => (measure === 'hits' ? compact.format(Number(n) || 0) : bytes(n));

/** @returns {Promise<any>} */
async function get(path) {
  const res = await dash.fetch(`${state.base}${path}`, { cache: 3600 });
  if (!res.ok) throw Object.assign(new Error('http'), { status: res.status });
  return res.json();
}

function bars(dates) {
  chart.replaceChildren();
  const days = Object.entries(dates ?? {}).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const values = days.map(([, v]) => Number(v) || 0);
  for (const id of ['first', 'peak', 'last']) document.getElementById(id).textContent = '';
  if (values.length === 0) return;
  const high = Math.max(...values, 1);
  const peakAt = values.indexOf(Math.max(...values));
  const width = 300 / values.length;
  for (const [i, v] of values.entries()) {
    const rect = document.createElementNS(SVG, 'rect');
    rect.setAttribute('class', i === peakAt ? 'bar peak' : 'bar');
    const h = (v / high) * 96;
    rect.setAttribute('x', (i * width + width * 0.1).toFixed(2));
    rect.setAttribute('y', (100 - h).toFixed(2));
    rect.setAttribute('width', Math.max(width * 0.8, 0.4).toFixed(2));
    rect.setAttribute('height', h.toFixed(2));
    chart.append(rect);
  }
  const day = (key) => short.format(new Date(`${key}T00:00:00Z`));
  document.getElementById('first').textContent = day(days[0][0]);
  document.getElementById('last').textContent = day(days.at(-1)[0]);
  document.getElementById('peak').textContent =
    `Busiest: ${day(days[peakAt][0])}, ${show(values[peakAt])}`;
  chart.setAttribute(
    'aria-label',
    `${measure === 'hits' ? 'Hits' : 'Bandwidth'} per day from ${day(days[0][0])} to ${day(days.at(-1)[0])}; busiest ${day(days[peakAt][0])} with ${show(values[peakAt])}`,
  );
}

function item(label, value, total, picked, onPick) {
  const el = document.createElement(onPick ? 'button' : 'div');
  el.className = picked ? 'item picked' : 'item';
  if (el instanceof HTMLButtonElement) {
    el.type = 'button';
    el.setAttribute('aria-pressed', String(picked));
    el.addEventListener('click', onPick);
  }
  const name = document.createElement('span');
  name.className = 'label';
  name.textContent = label;
  name.title = label;
  const track = document.createElement('span');
  track.className = 'track';
  const fill = document.createElement('span');
  fill.className = 'fill';
  fill.style.width = `${Math.max((value / (total || 1)) * 100, 0.5).toFixed(1)}%`;
  track.append(fill);
  const num = document.createElement('span');
  num.className = 'num';
  num.textContent = show(value);
  el.append(name, track, num);
  const li = document.createElement('li');
  li.append(el);
  return li;
}

function drawLists() {
  const vs = [...state.versions].sort(
    (a, b) => (b[measure]?.total ?? 0) - (a[measure]?.total ?? 0),
  );
  const vTop = Math.max(...vs.map((v) => v[measure]?.total ?? 0), 1);
  document.getElementById('versions').replaceChildren(
    ...vs.map((v) =>
      item(v.version, v[measure]?.total ?? 0, vTop, v.version === state.picked, () => {
        state.picked = v.version;
        void drawFiles();
        drawLists();
      }),
    ),
  );
  const files = state.files.get(state.picked) ?? [];
  const sorted = [...files].sort((a, b) => (b[measure]?.total ?? 0) - (a[measure]?.total ?? 0));
  const fTop = Math.max(...sorted.map((f) => f[measure]?.total ?? 0), 1);
  document
    .getElementById('files')
    .replaceChildren(...sorted.map((f) => item(f.name, f[measure]?.total ?? 0, fTop, false, null)));
  document.getElementById('files-title').textContent = state.picked
    ? `Top files of ${state.picked}`
    : 'Top files';
}

async function drawFiles() {
  const v = state.picked;
  if (!v || state.files.has(v)) return drawLists();
  try {
    const files = await get(`@${encodeURIComponent(v)}/files?period=${state.period}&limit=10`);
    state.files.set(v, Array.isArray(files) ? files : []);
  } catch (err) {
    state.files.set(v, []);
    note.textContent = err.status ? `jsDelivr answered ${err.status} for the files` : failure(err);
  }
  if (v === state.picked) drawLists();
}

function drawTotals() {
  const series = state.stats?.[measure];
  const total = Number(series?.total) || 0;
  const big = document.getElementById('total');
  big.textContent = show(total);
  big.title = measure === 'hits' ? `${full.format(total)} hits` : `${full.format(total)} bytes`;
  const change = document.getElementById('change');
  change.replaceChildren(
    `${measure === 'hits' ? 'hits' : 'served'} in the ${state.periodLabel.toLowerCase()}`,
  );
  const prev = Number(series?.prev?.total);
  if (prev > 0) {
    const pct = Math.round(((total - prev) / prev) * 1000) / 10;
    const span = document.createElement('span');
    span.className = pct >= 0 ? 'up' : 'down';
    span.textContent = `${pct >= 0 ? '+' : ''}${pct}%`;
    change.append(' · ', span, ' on the period before');
  }
  const rank = series?.rank;
  if (rank) change.append(` · #${full.format(Number(rank))} on jsDelivr`);
  bars(series?.dates);
}

function draw() {
  document.getElementById('by-hits').setAttribute('aria-pressed', String(measure === 'hits'));
  document.getElementById('by-bytes').setAttribute('aria-pressed', String(measure !== 'hits'));
  drawTotals();
  drawLists();
}

document.getElementById('by-hits').addEventListener('click', () => {
  measure = 'hits';
  draw();
});
document.getElementById('by-bytes').addEventListener('click', () => {
  measure = 'bandwidth';
  draw();
});

async function load() {
  const name = String(dash.props.package ?? '').trim();
  const gh = dash.props.source === 'GitHub';
  state.periodLabel = String(dash.props.period ?? 'Last month');
  state.period = PERIODS[state.periodLabel] ?? 'month';
  document.getElementById('name').textContent = name ? `${name} on jsDelivr` : 'jsDelivr';
  if (!(gh ? GH : NPM).test(name)) {
    state.stats = null;
    state.versions = [];
    draw();
    note.textContent = gh
      ? 'Set owner/repo in the pane settings'
      : 'Set an npm package name in the pane settings';
    return;
  }
  const base = `https://data.jsdelivr.com/v1/stats/packages/${gh ? 'gh' : 'npm'}/${name}`;
  if (base !== state.base) state.picked = '';
  state.base = base;
  state.files = new Map();
  note.textContent = '';
  try {
    const [stats, versions] = await Promise.all([
      get(`?period=${state.period}`),
      get(`/versions?period=${state.period}&limit=10`),
    ]);
    state.stats = stats;
    state.versions = Array.isArray(versions) ? versions.filter((v) => v?.version) : [];
    if (!state.versions.some((v) => v.version === state.picked))
      state.picked = state.versions[0]?.version ?? '';
    draw();
    if (!(Number(state.stats?.hits?.total) > 0))
      note.textContent = `No hits in the ${state.periodLabel.toLowerCase()}`;
    await drawFiles();
  } catch (err) {
    state.stats = null;
    state.versions = [];
    draw();
    if (err.status === 404) note.textContent = 'jsDelivr has no package by that name';
    else if (err.status) note.textContent = `jsDelivr answered ${err.status}`;
    else note.textContent = failure(err);
  }
}

dash.refresh(21_600, load);
dash.onProps(load);
