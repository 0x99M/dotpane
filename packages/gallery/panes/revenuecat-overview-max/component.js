// Up to three RevenueCat projects every 30 minutes: each project's overview metrics (one call
// each, with its own key) added up, and one RevenueCat chart for the selected project.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.revenuecat.com/v2/projects/';
const SVG = 'http://www.w3.org/2000/svg';
const KEYS = [
  'Bearer {{secrets.REVENUECAT_KEY}}',
  'Bearer {{secrets.REVENUECAT_KEY_2}}',
  'Bearer {{secrets.REVENUECAT_KEY_3}}',
];
const CHARTS = {
  MRR: 'mrr',
  Revenue: 'revenue',
  'Active subscriptions': 'actives',
  'Active trials': 'trials',
};
const DAY = 86_400_000;

/** @type {{ id: string, name: string, key: string, metrics: Record<string, number> | null, error: string }[]} */
let projects = [];
let selected = 0;
/** @type {{ key: string, points: { t: number, v: number, open: boolean }[], money: boolean, title: string } | null} */
let chart = null;

const currency = () => String(dash.props.currency || 'USD');

function money(value, compact = false) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency(),
      notation: compact ? 'compact' : 'standard',
      maximumFractionDigits: compact || value >= 1000 ? 0 : 2,
    }).format(value);
  } catch {
    return `${String(Math.round(value))} ${currency()}`;
  }
}

const count = (value, compact = false) =>
  new Intl.NumberFormat(undefined, compact ? { notation: 'compact' } : {}).format(value);

function configured() {
  const list = [];
  for (const [i, suffix] of ['', '2', '3'].entries()) {
    const id = String(dash.props[`projectId${suffix}`] ?? '').trim();
    if (!/^[A-Za-z0-9_-]{3,64}$/u.test(id)) continue;
    const name = String(dash.props[`projectName${suffix}`] ?? '').trim() || id;
    list.push({ id, name, key: KEYS[i], metrics: null, error: '' });
  }
  return list;
}

function failure(status) {
  if (status === 401 || status === 403) return 'check its key';
  if (status === 404) return 'check the project ID';
  if (status === 429) return 'rate limited, try later';
  return `RevenueCat answered ${String(status)}`;
}

async function readOverview(p) {
  try {
    const res = await dash.fetch(`${API}${p.id}/metrics/overview?currency=${currency()}`, {
      headers: { authorization: p.key },
      cache: 900,
    });
    if (!res.ok) {
      p.error = failure(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    p.metrics = {};
    for (const m of Array.isArray(body?.metrics) ? body.metrics : [])
      if (m && typeof m.id === 'string' && Number.isFinite(Number(m.value)))
        p.metrics[m.id] = Number(m.value);
  } catch (err) {
    p.error =
      err?.code === 'PROXY_SECRET_NOT_BOUND' ? 'add its key in settings' : String(err?.code ?? err);
  }
}

/** A time in ms from seconds, ms or a date string. */
function time(t) {
  if (typeof t === 'string') return Date.parse(t);
  const n = Number(t);
  if (!Number.isFinite(n)) return NaN;
  return n > 1e12 ? n : n * 1000;
}

/** RevenueCat sends points as [time, value, …] arrays or as { cohort, measure, value } objects. */
function points(body, monthly) {
  const values = Array.isArray(body?.values) ? body.values : [];
  const out = [];
  const start = time(body?.start_date);
  values.forEach((v, i) => {
    if (Array.isArray(v)) {
      if (v.length >= 2 && Number(v[0]) > 1e9) out.push({ t: time(v[0]), v: Number(v[1]) });
      else if (v.length === 1 && Number.isFinite(start))
        out.push({ t: monthly ? start + i * 30.44 * DAY : start + i * DAY, v: Number(v[0]) });
    } else if (v && typeof v === 'object') {
      if (Number(v.measure ?? 0) !== 0) return;
      out.push({
        t: time(v.cohort ?? v.date ?? v.timestamp),
        v: Number(v.value),
        open: v.incomplete === true,
      });
    }
  });
  return out
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v))
    .map((p) => ({ t: p.t, v: p.v, open: p.open === true }))
    .sort((a, b) => a.t - b.t);
}

function iso(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

async function readChart() {
  const p = projects[selected];
  if (!p) return;
  const label = String(dash.props.chart || 'MRR');
  const name = CHARTS[label] ?? 'mrr';
  const range = String(dash.props.range || '90 days');
  const monthly = range === '12 months';
  const days = range === '30 days' ? 30 : monthly ? 365 : 90;
  const key = `${p.id}|${name}|${range}|${currency()}`;
  const query = `resolution=${monthly ? '2' : '0'}&start_date=${iso(Date.now() - days * DAY)}&end_date=${iso(Date.now())}&currency=${currency()}`;
  try {
    const res = await dash.fetch(`${API}${p.id}/charts/${name}?${query}`, {
      headers: { authorization: p.key },
      cache: 900,
    });
    if (!res.ok) {
      chart = { key, points: [], money: false, title: `${label}: ${failure(res.status)}` };
      return;
    }
    /** @type {any} */
    const body = await res.json();
    chart = {
      key,
      points: points(body, monthly),
      money: name === 'mrr' || name === 'revenue',
      title: `${String(body?.display_name || label)} · ${p.name} · ${range}`,
    };
  } catch (err) {
    chart = { key, points: [], money: false, title: `${label}: ${String(err?.code ?? 'error')}` };
  }
}

async function load() {
  projects = configured();
  if (projects.length === 0) {
    note.textContent = 'Add your RevenueCat project ID in the settings.';
    return;
  }
  if (selected >= projects.length) selected = 0;
  await Promise.all(projects.map(readOverview));
  await readChart();
  render();
}

function render() {
  const ok = projects.filter((p) => p.metrics);
  const sum = (id) => ok.reduce((s, p) => s + (p.metrics[id] ?? 0), 0);
  $('t-mrr').textContent = ok.length ? money(sum('mrr')) : '–';
  $('t-subs').textContent = ok.length ? count(sum('active_subscriptions')) : '–';
  $('t-trials').textContent = ok.length ? count(sum('active_trials')) : '–';
  $('t-revenue').textContent = ok.length ? money(sum('revenue')) : '–';

  $('projects').hidden = projects.length < 2;
  $('rows').replaceChildren(
    ...projects.map((p) => {
      const tr = document.createElement('tr');
      const cells = p.metrics
        ? [
            p.name,
            money(p.metrics.mrr ?? 0),
            count(p.metrics.active_subscriptions ?? 0),
            count(p.metrics.active_trials ?? 0),
          ]
        : [p.name, p.error || '–', '', ''];
      for (const text of cells) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      if (!p.metrics) tr.className = 'bad';
      return tr;
    }),
  );

  $('tabs').replaceChildren(
    ...(projects.length < 2 ? [] : projects).map((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(i === selected));
      b.textContent = p.name;
      b.addEventListener('click', () => {
        if (i === selected) return;
        selected = i;
        void readChart().then(render);
      });
      return b;
    }),
  );

  drawChart();
  const failed = projects.find((p) => p.error);
  note.textContent = failed
    ? `${failed.name}: ${failed.error}.`
    : `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  $('when').textContent =
    `${String(projects.length)} ${projects.length === 1 ? 'project' : 'projects'}`;
}

function drawChart() {
  const pts = chart?.points ?? [];
  const fmt = (v) => (chart?.money ? money(v, true) : count(v, true));
  $('chart-title').textContent = chart?.title ?? 'Chart';
  const g = $('plot-g');
  if (pts.length === 0) {
    g.replaceChildren();
    $('chart-change').textContent = 'No data for this range';
    $('first').textContent = '';
    $('top').textContent = '';
    $('last').textContent = '';
    $('plot').setAttribute('aria-label', 'No chart data');
    return;
  }
  const top = Math.max(...pts.map((p) => p.v), 1);
  const date = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  $('first').textContent = date(pts[0].t);
  $('last').textContent = date(pts[pts.length - 1].t);
  $('top').textContent = `top ${fmt(top)}`;
  const firstV = pts[0].v;
  const lastV = pts[pts.length - 1].v;
  const isRevenue = chart.title.toLowerCase().startsWith('revenue');
  if (isRevenue) {
    const total = pts.reduce((s, p) => s + p.v, 0);
    $('chart-change').textContent = `${fmt(total)} in total`;
  } else {
    const change = firstV > 0 ? ((lastV - firstV) / firstV) * 100 : 0;
    $('chart-change').textContent =
      `${fmt(lastV)} now · ${change >= 0 ? '+' : ''}${change.toFixed(1)}% over the range`;
  }
  const w = 600 / pts.length;
  const y = (v) => 116 - (Math.max(v, 0) / top) * 110;
  const shapes = [];
  if (isRevenue) {
    pts.forEach((p, i) => {
      const r = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      r.setAttribute('x', (i * w + w * 0.15).toFixed(1));
      r.setAttribute('width', Math.max(w * 0.7, 0.5).toFixed(1));
      r.setAttribute('y', y(p.v).toFixed(1));
      r.setAttribute('height', Math.max(116 - y(p.v), 0.5).toFixed(1));
      if (p.open || i === pts.length - 1) r.setAttribute('class', 'hi');
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `${date(p.t)}: ${fmt(p.v)}`;
      r.append(tip);
      shapes.push(r);
    });
  } else {
    const xy = pts.map((p, i) => `${(i * w + w / 2).toFixed(1)},${y(p.v).toFixed(1)}`);
    const area = /** @type {SVGPolygonElement} */ (document.createElementNS(SVG, 'polygon'));
    area.setAttribute(
      'points',
      [`${(w / 2).toFixed(1)},116`, ...xy, `${((pts.length - 1) * w + w / 2).toFixed(1)},116`].join(
        ' ',
      ),
    );
    const line = /** @type {SVGPolylineElement} */ (document.createElementNS(SVG, 'polyline'));
    line.setAttribute('points', xy.join(' '));
    shapes.push(area, line);
  }
  g.replaceChildren(...shapes);
  $('plot').setAttribute(
    'aria-label',
    `${chart.title}: from ${fmt(firstV)} on ${date(pts[0].t)} to ${fmt(lastV)} on ${date(pts[pts.length - 1].t)}`,
  );
}

dash.refresh(1800, load);
dash.onProps(() => {
  chart = null;
  void load();
});
