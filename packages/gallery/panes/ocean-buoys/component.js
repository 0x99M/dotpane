// Shows the latest waves and wind at a NOAA NDBC buoy (public five-day text file, no key),
// taking each value from the newest line that has it, in US or metric units.
const POINTS = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
];
const note = document.getElementById('note');

class Problem extends Error {}

function station() {
  const id = String(dash.props.station ?? '')
    .trim()
    .toUpperCase();
  return /^[A-Z0-9]{4,7}$/.test(id) ? id : '';
}

function us() {
  return !String(dash.props.units ?? '').startsWith('Metric');
}

/** Rows of the NDBC text, newest first, each a map from column name to number (NaN for MM). */
function parse(text) {
  const lines = String(text).split('\n');
  const header = lines.find((l) => l.startsWith('#YY'));
  if (header === undefined) return [];
  const cols = header.slice(1).trim().split(/\s+/);
  return lines
    .filter((l) => l.trim() && !l.startsWith('#'))
    .map((l) => {
      const parts = l.trim().split(/\s+/);
      const row = new Map(cols.map((c, i) => [c, parts[i] === 'MM' ? NaN : Number(parts[i])]));
      const t = Date.UTC(
        row.get('YY'),
        row.get('MM') - 1,
        row.get('DD'),
        row.get('hh'),
        row.get('mm'),
      );
      return { t, row };
    })
    .filter((r) => Number.isFinite(r.t))
    .sort((a, b) => b.t - a.t);
}

function latest(rows, col) {
  for (const r of rows) {
    const v = r.row.get(col);
    if (Number.isFinite(v)) return { v, t: r.t };
  }
  return null;
}

function compass(deg) {
  return POINTS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

function height(m) {
  return us() ? `${(m * 3.28084).toFixed(1)}` : m.toFixed(1);
}

function speed(ms) {
  return us() ? `${Math.round(ms * 1.94384)} kt` : `${ms.toFixed(1)} m/s`;
}

function temp(c) {
  return us() ? `${Math.round((c * 9) / 5 + 32)} °F` : `${c.toFixed(1)} °C`;
}

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function set(id, text) {
  document.getElementById(id).textContent = text;
}

async function load() {
  const id = station();
  set('title', String(dash.props.name ?? '').trim() || 'Ocean buoy');
  set('station', id ? `NDBC ${id}` : '');
  if (!id) {
    note.textContent = 'Enter an NDBC station ID in settings.';
    return;
  }
  try {
    const res = await dash.fetch(`https://www.ndbc.noaa.gov/data/5day2/${id}_5day.txt`, {
      cache: 600,
    });
    if (res.status === 404) throw new Problem(`NDBC has no recent data for station ${id}.`);
    if (!res.ok) throw new Problem(`NDBC answered ${res.status}. Trying again in 10 minutes.`);
    const rows = parse(await res.text());
    if (rows.length === 0) throw new Problem(`NDBC has no recent data for station ${id}.`);
    const wave = latest(rows, 'WVHT');
    const period = latest(rows, 'DPD') ?? latest(rows, 'APD');
    const dir = latest(rows, 'MWD');
    const wspd = latest(rows, 'WSPD');
    const wdir = latest(rows, 'WDIR');
    const gust = latest(rows, 'GST');
    const water = latest(rows, 'WTMP');
    const air = latest(rows, 'ATMP');
    set('wave', wave ? height(wave.v) : '–');
    set('wave-unit', wave ? (us() ? 'ft' : 'm') : '');
    const swell = [];
    if (period) swell.push(`every ${Math.round(period.v)} s`);
    if (dir) swell.push(`from ${compass(dir.v)}`);
    set('swell', swell.join(' '));
    set('wind', wspd ? `${wdir ? `${compass(wdir.v)} ` : ''}${speed(wspd.v)}` : 'No reading');
    set('gust', gust ? speed(gust.v) : 'No reading');
    set('water', water ? temp(water.v) : 'No reading');
    set('air', air ? temp(air.v) : 'No reading');
    note.textContent = wave
      ? `Waves measured ${ago(wave.t)} · latest line ${ago(rows[0].t)}`
      : `This station reports no waves · latest line ${ago(rows[0].t)}`;
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('NDBC call failed:', err?.code ?? err);
      note.textContent = 'Could not reach NDBC.';
    }
  }
}

dash.refresh(600, load);
dash.onProps(load);
