// Plausible traffic explorer: totals against the period before, visitors per day, and the top
// sources, campaigns, countries, devices or pages with their change. Three calls every 10 minutes.
const VIEWS = [
  { id: 'source', label: 'Source', property: 'visit:source', none: 'sources' },
  { id: 'utm_campaign', label: 'Campaign', property: 'visit:utm_campaign', none: 'campaigns' },
  { id: 'country', label: 'Country', property: 'visit:country', none: 'countries' },
  { id: 'device', label: 'Device', property: 'visit:device', none: 'devices' },
  { id: 'page', label: 'Page', property: 'event:page', none: 'pages' },
];
const FRESH = 10 * 60_000;
const $ = (id) => document.getElementById(id);
const title = $('title');
const status = $('status');
const line = $('line');
const rows = $('rows');
const views = $('views');
let okStatus = '';

let view = 'source';
try {
  const saved = await dash.storage.get('view');
  if (VIEWS.some((v) => v.id === saved)) view = String(saved);
} catch (err) {
  dash.log('storage:', err?.code ?? err);
}
/** Current rows per site, period and view: { at, rows } */
const current = new Map();
/** Rows of the period before, per site, view and dates: { counts, complete } */
const before = new Map();
let regionNames = null;
try {
  regionNames = new Intl.DisplayNames(undefined, { type: 'region' });
} catch {
  regionNames = null;
}

const ymd = (d) => d.toLocaleDateString('en-CA');
const days = () => Number(/^(\d+)d$/u.exec(String(dash.props.period))?.[1] ?? 30) || 30;
const site = () => String(dash.props.site || 'example.com').trim();

// The last n days up to today, and the n days before them, in the browser's own dates.
function ranges(n) {
  const end = new Date();
  const start = new Date(end);
  start.setDate(end.getDate() - (n - 1));
  const pEnd = new Date(start);
  pEnd.setDate(start.getDate() - 1);
  const pStart = new Date(pEnd);
  pStart.setDate(pEnd.getDate() - (n - 1));
  return { now: `${ymd(start)},${ymd(end)}`, before: `${ymd(pStart)},${ymd(pEnd)}` };
}

async function get(path, params, cache = 0) {
  const query = new URLSearchParams({ site_id: site(), period: 'custom', ...params });
  const res = await dash.fetch(`https://plausible.io/api/v1/stats/${path}?${query}`, {
    headers: { authorization: 'Bearer {{secrets.PLAUSIBLE_KEY}}' },
    ...(cache > 0 ? { cache } : {}),
  });
  if (!res.ok) {
    dash.log('Plausible answered', res.status, await res.text());
    throw { status: res.status };
  }
  /** @type {any} */
  const body = await res.json();
  return body;
}

function fail(err) {
  if (err?.status === 401) status.textContent = 'Plausible answered 401 — check the API key';
  else if (err?.status === 400 || err?.status === 404)
    status.textContent = `Plausible answered ${err.status} — check the site name`;
  else if (err?.status) status.textContent = `Plausible answered ${err.status}`;
  else {
    status.textContent = `Couldn't reach Plausible (${err?.code ?? 'error'})`;
    dash.log('Plausible call failed:', err?.code ?? err);
  }
}

async function load() {
  const n = days();
  const { now } = ranges(n);
  title.textContent = `${site()} · last ${n} days`;
  try {
    const [aggregate, series] = await Promise.all([
      get('aggregate', {
        date: now,
        metrics: 'visitors,pageviews,bounce_rate,visit_duration',
        compare: 'previous_period',
      }),
      get('timeseries', { date: now, metrics: 'visitors', interval: 'day' }),
      loadView(true),
    ]);
    drawTotals(aggregate?.results ?? {});
    drawLine(Array.isArray(series?.results) ? series.results : []);
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    okStatus = `vs the ${n} days before · ${time}`;
    status.textContent = okStatus;
  } catch (err) {
    fail(err);
  }
}

// The rows of the chosen view, from memory if read in the last 10 minutes.
async function loadView(refresh = false) {
  const n = days();
  const { now, before: then } = ranges(n);
  const v = VIEWS.find((x) => x.id === view) ?? VIEWS[0];
  const key = `${site()}|${now}|${v.id}`;
  const oldKey = `${site()}|${then}|${v.id}`;
  let mine = current.get(key);
  if (refresh || !mine || Date.now() - mine.at > FRESH) {
    const body = await get('breakdown', {
      date: now,
      property: v.property,
      metrics: 'visitors',
      limit: '20',
    });
    mine = { at: Date.now(), rows: Array.isArray(body?.results) ? body.results : [] };
    current.set(key, mine);
  }
  // The period before only changes when the day does: one call per view a day.
  if (!before.has(oldKey)) {
    const body = await get(
      'breakdown',
      { date: then, property: v.property, metrics: 'visitors', limit: '100' },
      3600,
    );
    const list = Array.isArray(body?.results) ? body.results : [];
    before.set(oldKey, {
      counts: new Map(list.map((r) => [String(r[v.id] ?? ''), Number(r.visitors) || 0])),
      complete: list.length < 100,
    });
  }
  drawRows(v, mine.rows, before.get(oldKey));
  if (!refresh && okStatus) status.textContent = okStatus;
}

const count = (n) => Math.round(n).toLocaleString();

function duration(s) {
  const secs = Math.round(Number(s) || 0);
  return secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`;
}

function setChange(el, change, unit = '%', lowerIsBetter = false) {
  el.className = 'c';
  if (typeof change !== 'number' || !Number.isFinite(change)) {
    el.textContent = '';
    return;
  }
  const r = Math.round(change);
  el.textContent = `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)}${unit} vs before`;
  if (r !== 0) el.classList.add(r > 0 !== lowerIsBetter ? 'up' : 'down');
}

function drawTotals(results) {
  const value = (m) => Number(results[m]?.value);
  const shown = {
    visitors: count(value('visitors') || 0),
    pageviews: count(value('pageviews') || 0),
    bounce_rate: `${Math.round(value('bounce_rate') || 0)}%`,
    visit_duration: duration(value('visit_duration')),
  };
  for (const [metric, text] of Object.entries(shown)) {
    $(`v-${metric}`).textContent = text;
    const bounce = metric === 'bounce_rate';
    setChange($(`c-${metric}`), results[metric]?.change, bounce ? ' pts' : '%', bounce);
  }
}

function drawLine(series) {
  const values = series.map((p) => Number(p.visitors) || 0);
  const svgNs = 'http://www.w3.org/2000/svg';
  if (values.length === 0) {
    line.replaceChildren();
    line.setAttribute('aria-label', 'No visitors per day');
    return;
  }
  const highest = Math.max(...values, 1);
  const step = values.length > 1 ? 300 / (values.length - 1) : 0;
  const points = values.map((v, i) => [i * step, 58 - (v / highest) * 54]);
  const area = /** @type {SVGElement} */ (document.createElementNS(svgNs, 'polygon'));
  area.setAttribute('class', 'area');
  area.setAttribute(
    'points',
    `0,60 ${points.map(([x, y]) => `${x},${y}`).join(' ')} ${points.at(-1)[0]},60`,
  );
  const trend = /** @type {SVGElement} */ (document.createElementNS(svgNs, 'polyline'));
  trend.setAttribute('class', 'trend');
  trend.setAttribute('points', points.map(([x, y]) => `${x},${y}`).join(' '));
  line.replaceChildren(area, trend);
  const best = values.indexOf(Math.max(...values));
  const day = (p) => String(p?.date ?? '').slice(0, 10);
  line.setAttribute(
    'aria-label',
    `Visitors per day from ${day(series[0])} to ${day(series.at(-1))}. Busiest: ${day(series[best])} with ${count(values[best])}. Last day: ${count(values.at(-1))}.`,
  );
}

function label(v, raw) {
  const name = String(raw ?? '');
  if (name === '') return '(none)';
  if (v.id === 'country' && regionNames) {
    try {
      return regionNames.of(name) || name;
    } catch {
      return name;
    }
  }
  return name;
}

function drawRows(v, list, old) {
  if (list.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = `No ${v.none} in this period`;
    rows.replaceChildren(li);
    return;
  }
  const highest = Math.max(...list.map((r) => Number(r.visitors) || 0), 1);
  rows.replaceChildren(
    ...list.map((r) => {
      const visitors = Number(r.visitors) || 0;
      const key = String(r[v.id] ?? '');
      const li = document.createElement('li');
      const bar = document.createElement('span');
      bar.className = 'bar';
      bar.style.width = `${(visitors / highest) * 100}%`;
      const name = document.createElement('span');
      name.dataset.dashPrivate = '';
      name.className = 'name';
      name.textContent = label(v, key);
      name.title = name.textContent;
      const num = document.createElement('span');
      num.dataset.dashPrivate = '';
      num.className = 'num';
      num.textContent = count(visitors);
      const delta = document.createElement('span');
      delta.dataset.dashPrivate = '';
      delta.className = 'delta';
      const prev = old?.counts.get(key);
      if (prev === undefined || prev === 0) {
        delta.textContent = old?.complete ? 'new' : '–';
      } else {
        const pct = Math.round(((visitors - prev) / prev) * 100);
        delta.textContent = `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)}%`;
        if (pct !== 0) delta.classList.add(pct > 0 ? 'up' : 'down');
      }
      delta.setAttribute('aria-label', `change: ${delta.textContent}`);
      li.append(bar, name, num, delta);
      return li;
    }),
  );
}

views.replaceChildren(
  ...VIEWS.map((v) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = v.label;
    button.setAttribute('aria-pressed', String(v.id === view));
    button.addEventListener('click', () => {
      if (view === v.id) return;
      view = v.id;
      for (const b of views.children) b.setAttribute('aria-pressed', String(b === button));
      loadView().catch(fail);
      dash.storage.set('view', view).catch((err) => dash.log('not saved:', err?.code ?? err));
    });
    return button;
  }),
);

dash.refresh(600, load);
dash.onProps(load);
