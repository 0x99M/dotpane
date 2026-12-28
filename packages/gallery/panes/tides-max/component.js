// Tide curves for several NOAA stations, every 30 minutes: each tab shows a station's next tide;
// the open one gets a 48-hour curve with highs and lows, the water temperature and a tide list.
const HOST = 'https://api.tidesandcurrents.noaa.gov/';
const SVG = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
let selected = 0;
/** @type {Map<string, { name: string, tides: { at: number, v: number, high: boolean }[] }>} */
const stations = new Map();
let curve = [];

function status(text) {
  $('status').hidden = !text;
  $('status').textContent = text;
}

const parse = (t) => Date.parse(`${String(t).replace(' ', 'T')}:00Z`);
const pad = (n) => String(n).padStart(2, '0');
const fmt = (ms, o) => new Intl.DateTimeFormat(undefined, o).format(ms);
const clock = (ms) => fmt(ms, { hour: 'numeric', minute: '2-digit' });
const dayClock = (ms) => fmt(ms, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

function beginDate(hoursBack) {
  const d = new Date(Date.now() - hoursBack * 3_600_000);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}%20${pad(d.getUTCHours())}:00`;
}

function until(ms) {
  const min = Math.round((ms - Date.now()) / 60_000);
  if (min < 60) return `in ${Math.max(min, 1)} min`;
  return `in ${Math.floor(min / 60)}h ${pad(min % 60)}m`;
}

const settings = () => {
  const metric = String(dash.props.units ?? '').startsWith('metres');
  return { metric, unit: metric ? 'm' : 'ft', units: metric ? 'metric' : 'english' };
};

function ids() {
  const list = Array.isArray(dash.props.stations) ? dash.props.stations : [];
  return [
    ...new Set(list.map((s) => String(s).trim()).filter((s) => /^[0-9A-Za-z]{5,10}$/u.test(s))),
  ].slice(0, 8);
}

const datagetter = (params) =>
  `${HOST}api/prod/datagetter?${params}&time_zone=gmt&format=json&application=dotpane`;

async function name(id) {
  const key = `station:${id}`;
  const saved = /** @type {any} */ (await dash.storage.get(key));
  if (saved && typeof saved.name === 'string') return saved.name;
  try {
    const res = await dash.fetch(`${HOST}mdapi/prod/webapi/stations/${id}.json`, { cache: 3600 });
    const s = res.ok ? /** @type {any} */ (await res.json()).stations?.[0] : undefined;
    if (!s || typeof s.name !== 'string') return `Station ${id}`;
    const label = typeof s.state === 'string' && s.state ? `${s.name}, ${s.state}` : s.name;
    await dash.storage.set(key, { name: label });
    return label;
  } catch {
    return `Station ${id}`;
  }
}

async function predictions(id, interval) {
  const { units } = settings();
  const res = await dash.fetch(
    datagetter(
      `product=predictions&station=${id}&begin_date=${beginDate(6)}&range=48&datum=MLLW&interval=${interval}&units=${units}`,
    ),
    { cache: 3600 },
  );
  const body = /** @type {any} */ (await res.json().catch(() => ({})));
  if (!res.ok || !Array.isArray(body.predictions))
    throw new Error(String(body.error?.message ?? `NOAA answered ${res.status}`).trim());
  return body.predictions
    .map((p) => ({ at: parse(p.t), v: Number(p.v), high: p.type === 'H' }))
    .filter((p) => Number.isFinite(p.at) && Number.isFinite(p.v));
}

function drawTabs() {
  const list = ids();
  const { unit } = settings();
  $('tabs').replaceChildren(
    ...list.map((id, i) => {
      const s = stations.get(id);
      const next = s?.tides.find((t) => t.at > Date.now());
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', String(i === selected));
      const title = document.createElement('strong');
      title.textContent = s?.name ?? `Station ${id}`;
      const sub = document.createElement('small');
      sub.textContent = next
        ? `${next.high ? 'High' : 'Low'} ${clock(next.at)} · ${next.v.toFixed(1)} ${unit}`
        : s
          ? 'No tides ahead'
          : 'Loading…';
      button.append(title, sub);
      button.addEventListener('click', () => {
        selected = i;
        void dash.storage.set('tab', id).catch(() => undefined);
        void loadSelected();
      });
      return button;
    }),
  );
}

function el(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function drawChart(points, tides) {
  const svg = $('chart');
  const box = svg.getBoundingClientRect();
  const W = Math.max(220, Math.round(box.width) || 420);
  const H = Math.max(100, Math.round(box.height) || 220);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  if (points.length < 2) return svg.replaceChildren(el('text', { x: 0, y: 14 }, 'No curve yet.'));
  const { unit } = settings();
  const left = 30;
  const top = 16;
  const bottom = H - 18;
  const t0 = points[0].at;
  const t1 = points.at(-1).at;
  const all = [...points, ...tides].map((p) => p.v);
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const margin = (hi - lo) * 0.1 || 0.5;
  const x = (t) => left + ((t - t0) / (t1 - t0)) * (W - left);
  const y = (v) => bottom - ((v - (lo - margin)) / (hi - lo + 2 * margin)) * (bottom - top);
  const nodes = [];
  for (const v of [lo, (lo + hi) / 2, hi]) {
    nodes.push(el('line', { x1: left, x2: W, y1: y(v), y2: y(v), class: 'grid' }));
    nodes.push(el('text', { x: 0, y: y(v) + 3 }, `${v.toFixed(1)}`));
  }
  nodes.push(el('text', { x: 0, y: top - 6 }, unit));
  // Ticks at local midnight and noon.
  const tick = new Date(t0);
  tick.setMinutes(0, 0, 0);
  for (let t = tick.getTime(); t <= t1; t += 3_600_000) {
    const h = new Date(t).getHours();
    if (t < t0 || (h !== 0 && h !== 12)) continue;
    nodes.push(el('line', { x1: x(t), x2: x(t), y1: top, y2: bottom, class: 'grid' }));
    nodes.push(
      el(
        'text',
        { x: x(t) + 3, y: H - 4 },
        h === 0 ? fmt(t, { weekday: 'short' }) : fmt(t, { hour: 'numeric' }),
      ),
    );
  }
  const line = points
    .map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(1)} ${y(p.v).toFixed(1)}`)
    .join('');
  nodes.push(el('path', { d: `${line}L${x(t1)} ${bottom}L${x(t0)} ${bottom}Z`, class: 'area' }));
  nodes.push(el('path', { d: line, class: 'line' }));
  for (const t of tides.filter((p) => p.at >= t0 && p.at <= t1)) {
    nodes.push(el('circle', { cx: x(t.at), cy: y(t.v), r: 3.5, class: t.high ? 'high' : 'low' }));
    nodes.push(
      el(
        'text',
        {
          x: Math.min(W - 22, Math.max(left + 22, x(t.at))),
          y: t.high ? y(t.v) - 7 : y(t.v) + 14,
          'text-anchor': 'middle',
          class: 'mark',
        },
        clock(t.at),
      ),
    );
  }
  const now = Date.now();
  if (now >= t0 && now <= t1) {
    nodes.push(el('line', { x1: x(now), x2: x(now), y1: top - 4, y2: bottom, class: 'now' }));
    nodes.push(el('text', { x: x(now) + 3, y: top - 6 }, 'now'));
  }
  svg.replaceChildren(...nodes);
  const highs = tides.filter((t) => t.high).length;
  svg.setAttribute(
    'aria-label',
    `Tide curve over ${Math.round((t1 - t0) / 3_600_000)} hours, ${highs} highs and ${tides.length - highs} lows, from ${lo.toFixed(1)} to ${hi.toFixed(1)} ${unit}`,
  );
}

function tile(key, tide, unit) {
  $(key).textContent = tide ? clock(tide.at) : '–';
  $(`${key}Sub`).textContent = tide
    ? `${tide.v.toFixed(1)} ${unit} · ${until(tide.at)}`
    : 'None ahead';
}

async function water(id) {
  const { metric } = settings();
  try {
    const res = await dash.fetch(
      datagetter(
        `product=water_temperature&station=${id}&date=latest&units=${metric ? 'metric' : 'english'}`,
      ),
      { cache: 600 },
    );
    const body = /** @type {any} */ (await res.json().catch(() => ({})));
    const reading = Array.isArray(body.data) ? body.data.at(-1) : undefined;
    const v = Number(reading?.v);
    if (!res.ok || !reading || reading.v === '' || !Number.isFinite(v)) {
      $('water').textContent = 'Not measured';
      $('waterAt').textContent = 'at this station';
      return;
    }
    $('water').textContent = `${v.toFixed(1)} °${metric ? 'C' : 'F'}`;
    const at = parse(reading.t);
    $('waterAt').textContent = Number.isFinite(at) ? `at ${clock(at)}` : '';
  } catch (err) {
    $('water').textContent = '–';
    $('waterAt').textContent = `Unavailable (${err?.code ?? 'error'})`;
  }
}

async function loadSelected() {
  drawTabs();
  const list = ids();
  const id = list[selected];
  if (!id) return;
  const { unit } = settings();
  const s = stations.get(id);
  const tides = s?.tides ?? [];
  const now = Date.now();
  const ahead = tides.filter((t) => t.at > now);
  tile(
    'nextHigh',
    ahead.find((t) => t.high),
    unit,
  );
  tile(
    'nextLow',
    ahead.find((t) => !t.high),
    unit,
  );
  const shown = ahead.length > 0 ? ahead : tides;
  $('list').replaceChildren(
    ...shown.map((t) => {
      const li = document.createElement('li');
      li.className = t.at < now ? 'past' : '';
      const a = document.createElement('span');
      a.textContent = `${t.high ? 'High' : 'Low'} ${dayClock(t.at)}`;
      const b = document.createElement('span');
      b.textContent = `${t.v.toFixed(1)} ${unit}`;
      li.append(a, b);
      return li;
    }),
  );
  const [points] = await Promise.all([predictions(id, '30').catch(() => []), water(id)]);
  curve = points;
  drawChart(curve, tides);
  if (!s) status(`No predictions for station ${id}. Check the ID.`);
  else
    status(
      tides.length > 0 && ahead.length === 0
        ? 'These tides are in the past; waiting for new predictions.'
        : '',
    );
}

async function load() {
  const list = ids();
  if (list.length === 0) return status('Add NOAA station IDs in settings, such as 9414290.');
  try {
    const tab = await dash.storage.get('tab');
    if (typeof tab === 'string' && list.includes(tab)) selected = list.indexOf(tab);
    if (selected >= list.length) selected = 0;
    const results = await Promise.allSettled(
      list.map(async (id) => ({ id, name: await name(id), tides: await predictions(id, 'hilo') })),
    );
    stations.clear();
    for (const r of results) if (r.status === 'fulfilled') stations.set(r.value.id, r.value);
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) dash.log('NOAA:', failed.reason?.code ?? failed.reason?.message);
    await loadSelected();
  } catch (err) {
    status(`Could not reach NOAA (${err?.code ?? err?.message ?? 'error'}).`);
    dash.log('NOAA call failed:', err?.code ?? err);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
dash.onResize(() => {
  const id = ids()[selected];
  if (curve.length > 1) drawChart(curve, stations.get(id)?.tides ?? []);
});
