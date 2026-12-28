// Every pollutant at an OpenAQ station near you with the US air quality index, a 7-day chart
// of daily PM2.5, and the nearby stations to switch between. Updates every 30 minutes.
const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const API = 'https://api.openaq.org/v3';
const HEADERS = { 'x-api-key': '{{secrets.OPENAQ_API_KEY}}' };
const DAY = 86_400_000;
// US EPA breakpoints for PM2.5 (µg/m³, May 2024) and the index range each one maps to.
/** @type {[number, number, number, number, string][]} */
const BANDS = [
  [0, 9, 0, 50, 'Good'],
  [9.1, 35.4, 51, 100, 'Moderate'],
  [35.5, 55.4, 101, 150, 'Unhealthy for sensitive groups'],
  [55.5, 125.4, 151, 200, 'Unhealthy'],
  [125.5, 225.4, 201, 300, 'Very unhealthy'],
  [225.5, 325.4, 301, 500, 'Hazardous'],
];
const COLOURS = ['#00e400', '#ffff00', '#ff7e00', '#ff0000', '#8f3f97', '#7e0023'];
const ORDER = ['pm25', 'pm10', 'pm1', 'no2', 'o3', 'so2', 'co', 'no', 'nox', 'bc'];
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });

let where = null;
let stations = [];
let chosen = null;
let place = '';

function bandOf(pm25) {
  const c = Math.floor(pm25 * 10) / 10;
  const i = BANDS.findIndex(([, hi]) => c <= hi);
  return i === -1 ? 5 : i;
}

function aqiOf(pm25) {
  const c = Math.floor(pm25 * 10) / 10;
  const i = bandOf(pm25);
  const [lo, hi, aLo, aHi] = BANDS[i];
  if (c > hi) return { aqi: 500, band: i };
  return { aqi: Math.round(((aHi - aLo) / (hi - lo)) * (Math.max(c, lo) - lo) + aLo), band: i };
}

function ago(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const min = Math.max(1, Math.round((Date.now() - t) / 60000));
  if (min < 60) return `${min} min ago`;
  return min < 2880 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function num(value) {
  if (!Number.isFinite(value)) return '–';
  return Math.abs(value) >= 10 ? String(Math.round(value)) : String(Number(value.toPrecision(2)));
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

function settings(props) {
  const lat = Math.min(Math.max(Number(props.latitude), -90), 90);
  const lon = Math.min(Math.max(Number(props.longitude), -180), 180);
  const km = Math.min(Math.max(Number(props.radius) || 10, 1), 25);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return {
    lat: lat.toFixed(4),
    lon: lon.toFixed(4),
    km,
    key: `${lat.toFixed(4)},${lon.toFixed(4)},${km}`,
  };
}

function trim(loc) {
  return {
    id: loc.id,
    name: String(loc.name ?? `Station ${loc.id}`),
    locality: loc.locality ? String(loc.locality) : '',
    provider: loc.provider?.name ? String(loc.provider.name) : '',
    distance: Number(loc.distance),
    last: loc.datetimeLast?.utc ?? '',
    sensors: (loc.sensors ?? []).map((s) => ({
      id: s.id,
      name: String(s.parameter?.name ?? ''),
      label: String(s.parameter?.displayName ?? s.parameter?.name ?? ''),
      units: String(s.parameter?.units ?? ''),
    })),
  };
}

const hasPm25 = (loc) => loc.sensors.some((s) => s.name === 'pm25');
const recent = (loc) => Date.now() - Date.parse(loc.last) < 3 * DAY;
const rank = (name) => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length);

class Problem extends Error {}

/** @returns {Promise<any>} */
async function getJson(url, cache) {
  const res = await dash.fetch(url, { headers: HEADERS, cache });
  if (res.ok) return res.json();
  dash.log('OpenAQ answered', res.status, url);
  if (res.status === 401 || res.status === 403)
    throw new Problem(`OpenAQ answered ${res.status} — check the API key`);
  if (res.status === 429) throw new Problem('OpenAQ rate limit; trying again later');
  throw new Problem(`OpenAQ answered ${res.status}`);
}

// The stations within the radius, looked up once a day and kept in storage.
async function findStations() {
  /** @type {any} */
  const saved = await dash.storage.get('stations').catch(() => undefined);
  if (saved && saved.key === where.key && Date.now() - saved.at < DAY && Array.isArray(saved.list))
    return saved.list;
  const body = await getJson(
    `${API}/locations?coordinates=${where.lat},${where.lon}&radius=${where.km * 1000}&limit=20`,
    3600,
  );
  const list = (Array.isArray(body?.results) ? body.results : [])
    .map(trim)
    .filter((l) => l.sensors.length > 0)
    .sort((a, b) => (a.distance || 0) - (b.distance || 0))
    .slice(0, 12);
  dash.storage
    .set('stations', { key: where.key, at: Date.now(), list })
    .catch((err) => dash.log('could not save stations:', err.code ?? err));
  return list;
}

function showProblem(text) {
  $('aqi').textContent = '–';
  $('level').textContent = text;
  $('level').style.background = '';
  $('level').style.color = '';
  $('rows').replaceChildren();
  $('updated').textContent = '';
}

function renderStations() {
  $('stations').replaceChildren(
    ...stations.map((s) => {
      const li = el('li');
      const b = el('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(chosen?.id === s.id));
      b.append(
        el('span', 'sname', s.name),
        el('span', 'sdist', Number.isFinite(s.distance) ? `${num(s.distance / 1000)} km` : ''),
        el(
          'span',
          'smeta',
          [s.provider, hasPm25(s) ? 'PM2.5' : 'no PM2.5', s.last ? `updated ${ago(s.last)}` : '']
            .filter(Boolean)
            .join(' · '),
        ),
      );
      b.addEventListener('click', () => {
        chosen = s;
        dash.storage
          .set('chosen', { key: where.key, id: s.id })
          .catch((err) => dash.log('could not save:', err.code ?? err));
        renderStations();
        void loadStation();
      });
      li.append(b);
      return li;
    }),
  );
}

function renderNow(latest) {
  const loc = chosen;
  $('station').textContent = [loc.name, loc.locality, loc.provider].filter(Boolean).join(' · ');
  const rows = loc.sensors
    .filter((s) => latest.has(s.id))
    .sort((a, b) => rank(a.name) - rank(b.name));
  const pm = rows.find((s) => s.name === 'pm25');
  if (pm && latest.get(pm.id).value >= 0) {
    const { aqi, band } = aqiOf(latest.get(pm.id).value);
    $('aqi').textContent = String(aqi);
    $('level').textContent = BANDS[band][4];
    $('level').style.background = COLOURS[band];
    $('level').style.color = band >= 3 ? '#fff' : '#1a1c1f';
    $('updated').textContent = `Updated ${ago(latest.get(pm.id).datetime?.utc)}`;
  } else {
    showProblem('No recent PM2.5 reading');
  }
  if (rows.length === 0) {
    const tr = el('tr');
    const td = el('td', 'empty', 'No recent readings at this station.');
    td.colSpan = 3;
    tr.append(td);
    $('rows').replaceChildren(tr);
    return;
  }
  $('rows').replaceChildren(
    ...rows.map((s) => {
      const r = latest.get(s.id);
      const tr = el('tr');
      tr.append(
        el('td', '', s.label),
        el('td', '', `${num(r.value)} ${s.units}`),
        el('td', '', ago(r.datetime?.utc)),
      );
      return tr;
    }),
  );
}

function renderChart(days, note) {
  const chart = $('chart');
  if (!days || days.length === 0) {
    chart.replaceChildren(
      svg('text', { x: 160, y: 70, 'text-anchor': 'middle', class: 'axis' }, note),
    );
    chart.setAttribute('aria-label', note);
    return;
  }
  const L = 30;
  const R = 314;
  const T = 8;
  const B = 120;
  const top = Math.max(12, ...days.map((d) => d.max ?? d.value)) * 1.1;
  const step = top > 100 ? 50 : top > 40 ? 20 : top > 20 ? 10 : 5;
  const yMax = Math.ceil(top / step) * step;
  const y = (v) => B - (Math.max(0, v) / yMax) * (B - T);
  const slot = (R - L) / days.length;
  const nodes = [];
  const grid = svg('g', { class: 'grid' });
  for (let v = 0; v <= yMax; v += step) {
    grid.append(svg('line', { x1: L, x2: R, y1: y(v), y2: y(v) }));
    nodes.push(
      svg('text', { x: L - 4, y: y(v) + 3, 'text-anchor': 'end', class: 'axis' }, String(v)),
    );
  }
  nodes.unshift(grid);
  if (yMax >= 9)
    nodes.push(
      svg('line', {
        x1: L,
        x2: R,
        y1: y(9),
        y2: y(9),
        stroke: '#3f5800',
        'stroke-dasharray': '3 3',
      }),
    );
  days.forEach((d, i) => {
    const cx = L + slot * i + slot / 2;
    const w = Math.min(26, slot * 0.6);
    nodes.push(
      svg('rect', {
        x: cx - w / 2,
        y: y(d.value),
        width: w,
        height: Math.max(1, B - y(d.value)),
        rx: 2,
        fill: COLOURS[bandOf(d.value)],
        class: 'bar',
      }),
    );
    if (Number.isFinite(d.min) && Number.isFinite(d.max))
      nodes.push(svg('line', { x1: cx, x2: cx, y1: y(d.min), y2: y(d.max), class: 'range' }));
    nodes.push(svg('text', { x: cx, y: B + 13, 'text-anchor': 'middle', class: 'axis' }, d.label));
  });
  chart.replaceChildren(...nodes);
  chart.setAttribute(
    'aria-label',
    `Daily PM2.5 averages: ${days.map((d) => `${d.label} ${num(d.value)}`).join(', ')} µg/m³`,
  );
}

async function loadChart(loc) {
  const pm = loc.sensors.find((s) => s.name === 'pm25');
  if (!pm) return renderChart([], 'This station does not measure PM2.5');
  const from = new Date(Date.now() - 7 * DAY).toISOString().slice(0, 10);
  const body = await getJson(`${API}/sensors/${pm.id}/days?date_from=${from}&limit=8`, 3600);
  const days = (Array.isArray(body?.results) ? body.results : [])
    .filter((d) => Number.isFinite(d.value) && d.period?.datetimeFrom?.utc)
    .sort((a, b) => a.period.datetimeFrom.utc.localeCompare(b.period.datetimeFrom.utc))
    .slice(-7)
    .map((d) => ({
      value: d.value,
      min: Number.isFinite(d.summary?.min) ? d.summary.min : undefined,
      max: Number.isFinite(d.summary?.max) ? d.summary.max : undefined,
      label: weekday.format(new Date(Date.parse(d.period.datetimeFrom.utc) + DAY / 2)),
    }));
  renderChart(days, 'No daily averages for the last week');
}

async function loadStation() {
  const loc = chosen;
  try {
    const [latestBody] = await Promise.all([
      getJson(`${API}/locations/${loc.id}/latest`, 600),
      loadChart(loc).catch((err) => {
        dash.log('chart failed:', err.message ?? err);
        renderChart([], err instanceof Problem ? err.message : 'Could not load the chart');
      }),
    ]);
    if (loc !== chosen) return;
    const latest = new Map();
    for (const r of Array.isArray(latestBody?.results) ? latestBody.results : [])
      if (Number.isFinite(r.value)) latest.set(r.sensorsId, r);
    renderNow(latest);
  } catch (err) {
    if (err instanceof Problem) return showProblem(err.message);
    dash.log('OpenAQ call failed:', err.code ?? err);
    showProblem('Could not reach OpenAQ');
  }
}

async function load() {
  where = settings(dash.props);
  place = String(dash.props.place ?? '').trim();
  $('place').textContent = place || 'Air quality';
  if (!where) return showProblem('Set a latitude and longitude');
  try {
    stations = await findStations();
    if (stations.length === 0) {
      renderStations();
      renderChart([], 'No stations nearby');
      return showProblem(`No station within ${where.km} km`);
    }
    /** @type {any} */
    const saved = await dash.storage.get('chosen').catch(() => undefined);
    chosen =
      (saved?.key === where.key && stations.find((s) => s.id === saved.id)) ||
      stations.find((s) => hasPm25(s) && recent(s)) ||
      stations.find(recent) ||
      stations[0];
    renderStations();
    await loadStation();
  } catch (err) {
    if (err instanceof Problem) return showProblem(err.message);
    dash.log('OpenAQ call failed:', err.code ?? err);
    showProblem('Could not reach OpenAQ');
  }
}

dash.refresh(1800, load);
dash.onProps(load);
