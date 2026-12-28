// Finds the nearest OpenAQ station that measures PM2.5 and shows its latest reading as a US
// air quality index every 30 minutes, with PM10, NO₂ and O₃ when the station has them.
const $ = (id) => document.getElementById(id);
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
const SHOWN = ['pm10', 'no2', 'o3', 'so2', 'co'];

function aqiOf(pm25) {
  const c = Math.floor(pm25 * 10) / 10;
  const i = BANDS.findIndex(([, hi]) => c <= hi);
  if (i === -1) return { aqi: 500, band: 5 };
  const [lo, hi, aLo, aHi] = BANDS[i];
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

function message(text) {
  $('aqi').textContent = '–';
  $('level').textContent = text;
  $('level').style.background = '';
  $('level').style.color = '';
  $('marker').hidden = true;
  $('pm25').textContent = '';
  $('others').replaceChildren();
  $('updated').textContent = '';
  $('station').textContent = '';
}

function settings(props) {
  const lat = Math.min(Math.max(Number(props.latitude), -90), 90);
  const lon = Math.min(Math.max(Number(props.longitude), -180), 180);
  const km = Math.min(Math.max(Number(props.radius) || 10, 1), 25);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat: lat.toFixed(4), lon: lon.toFixed(4), km };
}

// Keeps the parts of a location the pane needs, so it fits in storage.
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

// The nearest station with a recent PM2.5 reading, looked up once a day.
async function station(where) {
  const key = `${where.lat},${where.lon},${where.km}`;
  /** @type {any} */
  const saved = await dash.storage.get('station').catch(() => undefined);
  if (saved && saved.key === key && Date.now() - saved.at < DAY && saved.location)
    return saved.location;
  const body = await getJson(
    `${API}/locations?coordinates=${where.lat},${where.lon}&radius=${where.km * 1000}&limit=20`,
    3600,
  );
  const all = (Array.isArray(body?.results) ? body.results : []).map(trim).filter(hasPm25);
  all.sort((a, b) => (a.distance || 0) - (b.distance || 0));
  const best = all.find(recent) ?? all[0];
  if (!best) throw new Problem(`No PM2.5 station within ${where.km} km`);
  dash.storage
    .set('station', { key, at: Date.now(), location: best })
    .catch((err) => dash.log('could not save the station:', err.code ?? err));
  return best;
}

async function load() {
  const where = settings(dash.props);
  const place = String(dash.props.place ?? '').trim();
  $('place').textContent = place || 'Air quality';
  if (!where) return message('Set a latitude and longitude');
  try {
    const loc = await station(where);
    const body = await getJson(`${API}/locations/${loc.id}/latest`, 600);
    const latest = new Map();
    for (const r of Array.isArray(body?.results) ? body.results : [])
      if (Number.isFinite(r.value)) latest.set(r.sensorsId, r);
    const read = (name) => {
      const sensor = loc.sensors.find((s) => s.name === name && latest.has(s.id));
      return sensor ? { sensor, reading: latest.get(sensor.id) } : null;
    };
    const pm = read('pm25');
    $('station').textContent = [
      loc.name,
      loc.locality && loc.locality !== place ? loc.locality : '',
      Number.isFinite(loc.distance) ? `${num(loc.distance / 1000)} km away` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    if (pm && pm.reading.value >= 0) {
      const { aqi, band } = aqiOf(pm.reading.value);
      $('aqi').textContent = String(aqi);
      $('level').textContent = BANDS[band][4];
      $('level').style.background = COLOURS[band];
      $('level').style.color = band >= 3 ? '#fff' : '#1a1c1f';
      $('marker').hidden = false;
      const [, , aLo, aHi] = BANDS[band];
      const within = Math.min(Math.max((aqi - aLo) / (aHi - aLo), 0), 1);
      $('marker').style.left = `${((band + within) / BANDS.length) * 100}%`;
      $('scale').setAttribute('aria-label', `US AQI ${aqi}: ${BANDS[band][4]}`);
      $('pm25').textContent = `PM2.5 ${num(pm.reading.value)} ${pm.sensor.units}`;
      $('updated').textContent = ago(pm.reading.datetime?.utc);
    } else {
      message('No recent PM2.5 reading');
      $('station').textContent = loc.name;
    }
    $('others').replaceChildren(
      ...SHOWN.map(read)
        .filter(Boolean)
        .map(({ sensor, reading }) => {
          const li = document.createElement('li');
          li.append(document.createElement('span'), document.createElement('span'));
          li.firstChild.textContent = sensor.label;
          li.lastChild.textContent = `${num(reading.value)} ${sensor.units}`;
          return li;
        }),
    );
  } catch (err) {
    if (err instanceof Problem) return message(err.message);
    dash.log('OpenAQ call failed:', err.code ?? err);
    message('Could not reach OpenAQ');
  }
}

dash.refresh(1800, load);
dash.onProps(load);
