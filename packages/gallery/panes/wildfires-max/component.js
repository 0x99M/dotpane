// A week of NASA FIRMS fire detections around a place, with the user's map key: a map by age and
// power, a bar per day, and detections grouped into fires. Two calls, as FIRMS caps a call at 5 days.
const BASE = 'https://firms.modaps.eosdis.nasa.gov/api/area/csv/{{secrets.FIRMS_MAP_KEY}}';
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86400000;
const SOURCES = {
  'VIIRS NOAA-20': 'VIIRS_NOAA20_NRT',
  'VIIRS NOAA-21': 'VIIRS_NOAA21_NRT',
  'VIIRS S-NPP': 'VIIRS_SNPP_NRT',
  MODIS: 'MODIS_NRT',
};
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const $ = (id) => document.getElementById(id);
const map = $('map');

/** @type {any[]} */
let fires = [];
let center = { lat: 34.05, lon: -118.24, radius: 150 };
let day = '';
let picked = -1;
let problem = '';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(name, attrs) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function num(v, fallback, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function measure(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r;
  const dLon = (lon2 - lon1) * r;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  const km = 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
  const y = Math.sin(dLon) * Math.cos(lat2 * r);
  const x =
    Math.cos(lat1 * r) * Math.sin(lat2 * r) -
    Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos(dLon);
  const deg = (Math.atan2(y, x) / r + 360) % 360;
  return { km, dir: COMPASS[Math.round(deg / 45) % 8] };
}

function parse(text) {
  const lines = text.trim().split(/\r?\n/);
  const head = (lines[0] ?? '').split(',');
  if (head[0] !== 'latitude') return null;
  return lines.slice(1).map((line) => {
    const cells = line.split(',');
    return Object.fromEntries(head.map((h, i) => [h, cells[i] ?? '']));
  });
}

function when(row) {
  const t = String(row.acq_time ?? '').padStart(4, '0');
  return Date.parse(`${row.acq_date}T${t.slice(0, 2)}:${t.slice(2, 4)}:00Z`);
}

function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

function age(ms) {
  const d = (Date.now() - ms) / DAY;
  return d <= 1 ? 'age0' : d <= 3 ? 'age1' : 'age2';
}

async function call(url) {
  const res = await dash.fetch(url, { cache: 1800 });
  const text = await res.text();
  const rows = res.ok ? parse(text) : null;
  if (rows === null) {
    const said = text
      .replace(/<[^>]*>/g, ' ')
      .trim()
      .slice(0, 120);
    if (/invalid map_key/i.test(said)) throw new Error('FIRMS says the map key is not valid.');
    throw new Error(`FIRMS answered ${res.status}${said ? `: ${said}` : '.'}`);
  }
  return rows;
}

async function load() {
  const lat = num(dash.props.latitude, 34.05, -90, 90);
  const lon = num(dash.props.longitude, -118.24, -180, 180);
  const radius = num(dash.props.radius, 150, 5, 300);
  center = { lat, lon, radius };
  const sourceName = SOURCES[String(dash.props.source)]
    ? String(dash.props.source)
    : 'VIIRS NOAA-20';
  const source = SOURCES[sourceName];
  $('place').textContent = String(dash.props.place ?? '').trim() || 'Fire map';
  $('foot').textContent = `NASA FIRMS · ${sourceName} · times in your time zone`;
  $('ring').textContent = `Ring: ${Math.round(radius)} km`;
  const dLat = radius / 111;
  const dLon = radius / (111 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
  const box = [
    Math.max(-180, lon - dLon),
    Math.max(-90, lat - dLat),
    Math.min(180, lon + dLon),
    Math.min(90, lat + dLat),
  ]
    .map((v) => v.toFixed(3))
    .join(',');
  const early = new Date(Date.now() - 6 * DAY).toISOString().slice(0, 10);
  problem = '';
  try {
    const [recent, older] = await Promise.all([
      call(`${BASE}/${source}/${box}/5`),
      call(`${BASE}/${source}/${box}/2/${early}`),
    ]);
    const seen = new Set();
    fires = [...recent, ...older]
      .map((r) => {
        const la = Number(r.latitude);
        const lo = Number(r.longitude);
        return { lat: la, lon: lo, t: when(r), frp: Number(r.frp), ...measure(lat, lon, la, lo) };
      })
      .filter((f) => {
        const key = `${f.lat},${f.lon},${f.t}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return Number.isFinite(f.km) && f.km <= radius && Number.isFinite(f.t);
      });
  } catch (err) {
    dash.log('fire map failed:', err?.code ?? String(err));
    problem =
      err?.name === 'DashError'
        ? `Could not reach NASA FIRMS (${err.code}).`
        : String(err?.message ?? 'NASA FIRMS sent something unexpected.');
  }
  picked = -1;
  render();
}

/** Greedy grouping: each detection joins the first group whose centre is within 3 km. */
function group(list) {
  const groups = [];
  for (const f of [...list].sort((a, b) => (b.frp || 0) - (a.frp || 0))) {
    const g = groups.find((x) => measure(x.lat, x.lon, f.lat, f.lon).km <= 3);
    if (g) {
      g.items.push(f);
      g.last = Math.max(g.last, f.t);
      if (f.frp > g.peak) g.peak = f.frp;
    } else groups.push({ lat: f.lat, lon: f.lon, items: [f], last: f.t, peak: f.frp || 0, ...f });
  }
  return groups.sort((a, b) => a.km - b.km);
}

function dayKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function drawDays() {
  const box = $('days');
  const keys = [];
  for (let i = 6; i >= 0; i -= 1) keys.push(dayKey(Date.now() - i * DAY));
  const counts = keys.map((k) => fires.filter((f) => dayKey(f.t) === k).length);
  const top = Math.max(1, ...counts);
  box.replaceChildren(
    ...keys.map((k, i) => {
      const b = /** @type {HTMLButtonElement} */ (el('button'));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(day === k));
      const label = new Date(`${k}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short' });
      b.setAttribute('aria-label', `${label}: ${counts[i]} detections`);
      const bar = el('span', 'bar');
      bar.style.height = `${Math.round((counts[i] / top) * 44)}px`;
      b.append(el('span', 'n', String(counts[i])), bar, el('span', 'label', label));
      b.addEventListener('click', () => {
        day = day === k ? '' : k;
        picked = -1;
        render();
      });
      return b;
    }),
  );
}

function drawMap(list, groups) {
  map.replaceChildren(
    svg('circle', { class: 'disc', cx: 150, cy: 150, r: 140 }),
    svg('circle', { class: 'ring', cx: 150, cy: 150, r: 70 }),
    svg('line', { class: 'cross', x1: 144, x2: 156, y1: 150, y2: 150 }),
    svg('line', { class: 'cross', x1: 150, x2: 150, y1: 144, y2: 156 }),
  );
  const n = svg('text', { class: 'north', x: 150, y: 8, 'text-anchor': 'middle' });
  n.textContent = 'N';
  map.append(n);
  const k = Math.cos((center.lat * Math.PI) / 180);
  const inPick = picked >= 0 ? new Set(groups[picked]?.items ?? []) : null;
  for (const f of [...list].sort((a, b) => a.t - b.t)) {
    const x = 150 + (((f.lon - center.lon) * 111 * k) / center.radius) * 140;
    const y = 150 - (((f.lat - center.lat) * 111) / center.radius) * 140;
    const r = 2 + Math.min(6, Math.sqrt(Math.max(0, f.frp || 0)) / 2);
    map.append(
      svg('circle', {
        class: `fire ${age(f.t)}${inPick?.has(f) ? ' picked' : ''}`,
        cx: x.toFixed(1),
        cy: y.toFixed(1),
        r: r.toFixed(1),
      }),
    );
  }
  map.setAttribute(
    'aria-label',
    `Map of ${list.length} fire detections within ${Math.round(center.radius)} km`,
  );
}

function drawList(groups) {
  const box = $('fires');
  if (groups.length === 0) {
    box.replaceChildren(
      el(
        'li',
        'empty',
        problem || (fires.length === 0 ? 'No detections in range.' : 'None that day.'),
      ),
    );
    return;
  }
  box.replaceChildren(
    ...groups.slice(0, 60).map((g, i) => {
      const li = el('li');
      const b = /** @type {HTMLButtonElement} */ (el('button'));
      b.type = 'button';
      b.setAttribute('aria-current', String(i === picked));
      const power = g.peak > 0 ? `${g.peak.toFixed(0)} MW peak` : '';
      b.append(
        el('span', 'where', `${Math.round(g.km)} km ${g.dir}`),
        el('span', 'power', power),
        el(
          'span',
          'small',
          `${g.items.length} detection${g.items.length === 1 ? '' : 's'} · last ${ago(g.last)} · ${g.lat.toFixed(2)}, ${g.lon.toFixed(2)}`,
        ),
      );
      b.addEventListener('click', () => {
        picked = picked === i ? -1 : i;
        render();
      });
      li.append(b);
      return li;
    }),
  );
}

function render() {
  const list = day ? fires.filter((f) => dayKey(f.t) === day) : fires;
  const groups = group(list);
  $('summary').textContent = problem
    ? ''
    : `${list.length} detections · ${groups.length} fire${groups.length === 1 ? '' : 's'}`;
  drawDays();
  drawMap(list, groups);
  drawList(groups);
}

dash.refresh(1800, load);
dash.onProps(() => {
  day = '';
  void load();
});
