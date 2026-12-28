// Template: a line chart in SVG. Every 30 minutes one secret-free GET; the series is drawn in a
// 0..100 viewBox stretched to the pane (preserveAspectRatio="none" plus non-scaling strokes), so a
// resize needs no new call, and the label carries the numbers for screen readers.
const NS = 'http://www.w3.org/2000/svg';
const svg = document.getElementById('chart');
const msg = document.getElementById('msg');
/** @type {number[]} */
let series = [];

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function draw() {
  if (series.length < 2) return svg.replaceChildren();
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = max - min || 1;
  const points = series.map((v, i) => [
    (i / (series.length - 1)) * 100,
    95 - ((v - min) / span) * 90,
  ]);
  const line = points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  svg.setAttribute('viewBox', '0 0 100 100');
  const area = document.createElementNS(NS, 'polygon');
  area.setAttribute('class', 'area');
  area.setAttribute('points', `0,100 ${line} 100,100`);
  const path = document.createElementNS(NS, 'polyline');
  path.setAttribute('class', 'line');
  path.setAttribute('points', line);
  svg.replaceChildren(area, path);
  svg.setAttribute(
    'aria-label',
    `Temperature over the next ${String(series.length)} hours, from ${min.toFixed(1)} to ${max.toFixed(1)} °C`,
  );
  document.getElementById('range').textContent = `${min.toFixed(0)}–${max.toFixed(0)} °C`;
}

async function load() {
  msg.hidden = true;
  const lat = Number(dash.props.latitude);
  const lon = Number(dash.props.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return show('Set a latitude and longitude.');
  try {
    const res = await dash.fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${String(lat)}&longitude=${String(lon)}&hourly=temperature_2m&forecast_hours=24`,
      { cache: 900 },
    );
    if (!res.ok) return show(`Open-Meteo answered ${String(res.status)}.`);
    const data = /** @type {any} */ (await res.json());
    const temps = Array.isArray(data?.hourly?.temperature_2m) ? data.hourly.temperature_2m : [];
    series = temps.map(Number).filter(Number.isFinite);
    if (series.length === 0) return show('No forecast for this place.');
    document.getElementById('now').textContent = `${series[0].toFixed(1)} °C`;
    draw();
  } catch (err) {
    show(`Could not reach Open-Meteo (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.onResize(draw);
dash.refresh(1800, load);
dash.onProps(load);
