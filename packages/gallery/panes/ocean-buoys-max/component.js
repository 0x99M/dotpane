// Watches up to four NOAA NDBC buoys (public five-day text files, no key): latest waves and
// wind per buoy, and 24-hour or 5-day charts of wave height and wind with gusts for one of them.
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
const SVG = 'http://www.w3.org/2000/svg';
const cards = document.getElementById('cards');
const note = document.getElementById('note');

const state = {
  /** station id → { rows } or { error } */
  data: new Map(),
  selected: '',
  range: 24,
};

function stations() {
  const raw = Array.isArray(dash.props.stations) ? dash.props.stations : [];
  const seen = new Set();
  const out = [];
  for (const entry of raw) {
    const [first, ...rest] = String(entry).trim().split(/\s+/);
    const id = String(first ?? '').toUpperCase();
    if (!/^[A-Z0-9]{4,7}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: rest.join(' ') || `Station ${id}` });
  }
  return out.slice(0, 4);
}

function us() {
  return !String(dash.props.units ?? '').startsWith('Metric');
}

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

const height = (m) => (us() ? m * 3.28084 : m);
const speed = (ms) => (us() ? ms * 1.94384 : ms);
const hUnit = () => (us() ? 'ft' : 'm');
const sUnit = () => (us() ? 'kt' : 'm/s');

function temp(c) {
  return us() ? `${Math.round((c * 9) / 5 + 32)} °F` : `${c.toFixed(1)} °C`;
}

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

async function fetchStation(id) {
  try {
    const res = await dash.fetch(`https://www.ndbc.noaa.gov/data/5day2/${id}_5day.txt`, {
      cache: 600,
    });
    if (res.status === 404) return { error: `NDBC has no recent data for station ${id}.` };
    if (!res.ok) return { error: `NDBC answered ${res.status} for station ${id}.` };
    const rows = parse(await res.text());
    return rows.length ? { rows } : { error: `NDBC has no recent data for station ${id}.` };
  } catch (err) {
    dash.log('NDBC call failed:', id, err?.code ?? err);
    return state.data.get(id) ?? { error: 'Could not reach NDBC.' };
  }
}

async function load() {
  const list = stations();
  if (list.length === 0) {
    cards.replaceChildren();
    note.textContent = 'Add NDBC station IDs in settings.';
    return;
  }
  if (!list.some((s) => s.id === state.selected)) state.selected = list[0].id;
  const results = await Promise.all(list.map((s) => fetchStation(s.id)));
  state.data = new Map(list.map((s, i) => [s.id, results[i]]));
  render();
}

function render() {
  const list = stations();
  cards.replaceChildren(
    ...list.map((s) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'card';
      b.setAttribute('aria-pressed', String(s.id === state.selected));
      b.innerHTML =
        '<span class="name"></span><span class="wave"></span><span class="wind"></span>';
      const [name, wave, wind] = b.children;
      name.textContent = s.name;
      const d = state.data.get(s.id);
      const rows = d?.rows ?? [];
      const w = latest(rows, 'WVHT');
      const ws = latest(rows, 'WSPD');
      wave.textContent = w ? `${height(w.v).toFixed(1)} ${hUnit()}` : '–';
      wind.textContent = d?.error
        ? 'No data'
        : ws
          ? `Wind ${Math.round(speed(ws.v))} ${sUnit()}`
          : d
            ? 'No wind reading'
            : 'Loading…';
      b.addEventListener('click', () => {
        state.selected = s.id;
        render();
        save();
      });
      return b;
    }),
  );
  for (const b of document.querySelectorAll('[data-range]'))
    b.setAttribute('aria-pressed', String(Number(b.getAttribute('data-range')) === state.range));
  drawSelected(list.find((s) => s.id === state.selected));
}

function drawSelected(s) {
  const now = document.getElementById('now');
  const d = s ? state.data.get(s.id) : undefined;
  const rows = d?.rows ?? [];
  if (!s || rows.length === 0) {
    now.textContent = '';
    clear();
    note.textContent = d?.error ?? 'Loading buoys…';
    return;
  }
  const wave = latest(rows, 'WVHT');
  const period = latest(rows, 'DPD') ?? latest(rows, 'APD');
  const dir = latest(rows, 'MWD');
  const wdir = latest(rows, 'WDIR');
  const ws = latest(rows, 'WSPD');
  const water = latest(rows, 'WTMP');
  const parts = [s.name];
  if (wave)
    parts.push(
      `${height(wave.v).toFixed(1)} ${hUnit()}${period ? ` every ${Math.round(period.v)} s` : ''}${dir ? ` from ${compass(dir.v)}` : ''}`,
    );
  if (ws)
    parts.push(`wind ${wdir ? `${compass(wdir.v)} ` : ''}${Math.round(speed(ws.v))} ${sUnit()}`);
  if (water) parts.push(`water ${temp(water.v)}`);
  now.textContent = parts.join(' · ');
  // Chart the hours before the newest line, so an old file still shows a full chart.
  const end = rows[0].t;
  const start = end - state.range * 3600000;
  const span = rows.filter((r) => r.t >= start).reverse();
  const waves = series(span, 'WVHT', height);
  const winds = series(span, 'WSPD', speed);
  const gusts = series(span, 'GST', speed);
  chart('wave-chart', 'wave-cap', 'Wave height', hUnit(), [waves], start, end, 1);
  chart('wind-chart', 'wind-cap', 'Wind', sUnit(), [winds, gusts], start, end, 0);
  const others = [...state.data.values()].filter((x) => x.error).length;
  note.textContent = `Latest line ${ago(end)}${others ? ` · ${others} station${others > 1 ? 's' : ''} without data` : ''} · NOAA National Data Buoy Center`;
}

function series(rows, col, convert) {
  return rows
    .filter((r) => Number.isFinite(r.row.get(col)))
    .map((r) => ({ t: r.t, v: convert(r.row.get(col)) }));
}

function clear() {
  for (const id of ['wave-chart', 'wind-chart']) document.getElementById(id).replaceChildren();
}

function chart(svgId, capId, label, unit, lines, start, end, digits) {
  const svg = document.getElementById(svgId);
  const cap = document.getElementById(capId);
  svg.replaceChildren();
  const main = lines[0];
  if (main.length < 2) {
    cap.textContent = `${label}: not measured here`;
    svg.setAttribute('aria-label', `${label}: no readings`);
    return;
  }
  const values = main.map((p) => p.v);
  const top = Math.max(...lines.flat().map((p) => p.v), 0.1) * 1.1;
  const x = (t) => ((t - start) / Math.max(end - start, 1)) * 400;
  const y = (v) => 108 - (v / top) * 102;
  const path = (pts) =>
    pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join('');
  const area = document.createElementNS(SVG, 'path');
  area.setAttribute('class', 'area');
  area.setAttribute(
    'd',
    `${path(main)}L${x(main[main.length - 1].t).toFixed(1)} 110L${x(main[0].t).toFixed(1)} 110Z`,
  );
  svg.append(area);
  if (lines[1] && lines[1].length > 1) {
    const g = document.createElementNS(SVG, 'path');
    g.setAttribute('class', 'gust');
    g.setAttribute('d', path(lines[1]));
    svg.append(g);
  }
  const l = document.createElementNS(SVG, 'path');
  l.setAttribute('class', 'line');
  l.setAttribute('d', path(main));
  svg.append(l);
  const lo = Math.min(...values).toFixed(digits);
  const hi = Math.max(...values).toFixed(digits);
  const gustHi = lines[1]?.length ? Math.max(...lines[1].map((p) => p.v)).toFixed(digits) : '';
  const range = state.range === 24 ? '24 h' : '5 days';
  cap.textContent = `${label} ${lo}–${hi} ${unit}${gustHi ? ` · gusts to ${gustHi}` : ''} · ${range}`;
  svg.setAttribute(
    'aria-label',
    `${label} over ${range}, from ${lo} to ${hi} ${unit}${gustHi ? `, gusts up to ${gustHi} ${unit}` : ''}`,
  );
}

function save() {
  dash.storage
    .set('view', { selected: state.selected, range: state.range })
    .catch((err) => dash.log('could not save view:', err?.code ?? err));
}

for (const b of document.querySelectorAll('[data-range]'))
  b.addEventListener('click', () => {
    state.range = Number(b.getAttribute('data-range')) === 120 ? 120 : 24;
    render();
    save();
  });

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('view');
    if (saved && typeof saved === 'object') {
      if (typeof saved.selected === 'string') state.selected = saved.selected;
      if (saved.range === 120) state.range = 120;
    }
  } catch (err) {
    dash.log('could not read view:', err?.code ?? err);
  }
  render();
  dash.refresh(900, load);
}

dash.onProps(() => {
  state.data.clear();
  void load();
});
void start();
