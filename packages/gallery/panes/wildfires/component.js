// Satellite fire detections around a place over the last two days, from NASA FIRMS's area API
// with the user's map key: count, nearest, strongest and the last pass with a detection.
const BASE = 'https://firms.modaps.eosdis.nasa.gov/api/area/csv/{{secrets.FIRMS_MAP_KEY}}';
const SOURCES = {
  'VIIRS NOAA-20': 'VIIRS_NOAA20_NRT',
  'VIIRS NOAA-21': 'VIIRS_NOAA21_NRT',
  'VIIRS S-NPP': 'VIIRS_SNPP_NRT',
  MODIS: 'MODIS_NRT',
};
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const $ = (id) => document.getElementById(id);

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function num(v, fallback, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

/** Distance in km and compass direction from (a, b) to (c, d), all in degrees. */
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

/** FIRMS CSV rows as objects keyed by the header line. */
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

function high(row) {
  const c = String(row.confidence ?? '').toLowerCase();
  return c === 'h' || c === 'high' || (Number.isFinite(Number(c)) && Number(c) >= 80);
}

async function load() {
  const lat = num(dash.props.latitude, 34.05, -90, 90);
  const lon = num(dash.props.longitude, -118.24, -180, 180);
  const radius = num(dash.props.radius, 100, 5, 300);
  const sourceName = String(dash.props.source ?? '');
  const source = SOURCES[sourceName] ?? SOURCES['VIIRS NOAA-20'];
  $('place').textContent = String(dash.props.place ?? '').trim() || 'Fires nearby';
  $('range').textContent = `${Math.round(radius)} km · 2 days`;
  $('foot').textContent = `NASA FIRMS · ${SOURCES[sourceName] ? sourceName : 'VIIRS NOAA-20'}`;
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
  try {
    const res = await dash.fetch(`${BASE}/${source}/${box}/2`, { cache: 1800 });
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
    const fires = rows
      .map((r) => ({ ...r, ...measure(lat, lon, Number(r.latitude), Number(r.longitude)) }))
      .filter((r) => Number.isFinite(r.km) && r.km <= radius);
    render(fires);
    say('');
  } catch (err) {
    dash.log('fires failed:', err?.code ?? String(err));
    say(
      err?.name === 'DashError'
        ? `Could not reach NASA FIRMS (${err.code}).`
        : String(err?.message ?? 'NASA FIRMS sent something unexpected.'),
    );
  }
}

function render(fires) {
  const count = $('count');
  count.textContent = String(fires.length);
  count.className = fires.length > 0 ? 'big some' : 'big';
  $('countLabel').textContent = fires.length === 1 ? 'detection' : 'detections';
  if (fires.length === 0) {
    for (const id of ['nearest', 'strongest', 'last']) $(id).textContent = 'None';
    $('high').textContent = '0';
    return;
  }
  const nearest = fires.reduce((a, b) => (b.km < a.km ? b : a));
  $('nearest').textContent = `${Math.round(nearest.km)} km ${nearest.dir}`;
  const powered = fires.filter((f) => Number.isFinite(Number(f.frp)));
  const strongest = powered.length
    ? powered.reduce((a, b) => (Number(b.frp) > Number(a.frp) ? b : a))
    : null;
  $('strongest').textContent = strongest
    ? `${Number(strongest.frp).toFixed(0)} MW, ${Math.round(strongest.km)} km ${strongest.dir}`
    : '–';
  const times = fires.map(when).filter(Number.isFinite);
  $('last').textContent = times.length ? ago(Math.max(...times)) : '–';
  $('high').textContent = String(fires.filter(high).length);
}

dash.refresh(1800, load);
dash.onProps(load);
