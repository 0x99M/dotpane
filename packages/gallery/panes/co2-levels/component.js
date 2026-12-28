// The latest weekly CO2 average at Mauna Loa from NOAA GML's public CSV (keyless), every 6 hours,
// with the change on one and ten years ago and the last two years as a line.
const URL_WEEKLY = 'https://gml.noaa.gov/webdata/ccgg/trends/co2/co2_weekly_mlo.csv';
const SVG = 'http://www.w3.org/2000/svg';

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const chart = $('chart');
let weeks = [];

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'NOAA took too long';
  return code ? `Could not load (${code})` : 'Could not load';
}

const valid = (v) => Number.isFinite(v) && v > 0;
const signed = (v) =>
  Number.isFinite(v) ? `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)} ppm` : '–';

/** Rows of the weekly CSV: date, average, one and ten years ago. Comment lines start with #. */
function parse(text) {
  return text
    .split('\n')
    .filter((line) => /^\d{4},/u.test(line))
    .map((line) => {
      const [y, m, d, , avg, , y1, y10] = line.split(',').map(Number);
      return { date: Date.UTC(y, m - 1, d), avg, y1, y10 };
    })
    .filter((r) => Number.isFinite(r.date) && valid(r.avg));
}

function draw() {
  const W = Math.round(chart.clientWidth) || 300;
  const H = Math.round(chart.clientHeight) || 70;
  const recent = weeks.slice(-104);
  if (recent.length < 2) return;
  const lo = Math.min(...recent.map((r) => r.avg));
  const hi = Math.max(...recent.map((r) => r.avg));
  const x = (i) => 2 + ((W - 4) * i) / (recent.length - 1);
  const y = (v) => 4 + (H - 18) * (1 - (v - lo) / Math.max(0.1, hi - lo));
  const path = recent
    .map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(r.avg).toFixed(1)}`)
    .join('');
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const line = document.createElementNS(SVG, 'path');
  line.setAttribute('d', path);
  line.setAttribute('fill', 'none');
  line.setAttribute('stroke', '#1a1c1f');
  line.setAttribute('stroke-width', '1.5');
  const last = recent.at(-1);
  const dot = document.createElementNS(SVG, 'circle');
  dot.setAttribute('cx', String(x(recent.length - 1)));
  dot.setAttribute('cy', String(y(last.avg)));
  dot.setAttribute('r', '4');
  dot.setAttribute('fill', '#c9f24d');
  dot.setAttribute('stroke', '#1a1c1f');
  const label = (text, xPos, anchor) => {
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(xPos));
    t.setAttribute('y', String(H - 2));
    t.setAttribute('text-anchor', anchor);
    t.textContent = text;
    return t;
  };
  const yearOf = (ms) => String(new Date(ms).getUTCFullYear());
  chart.setAttribute(
    'aria-label',
    `Weekly CO2 over two years, from ${recent[0].avg.toFixed(1)} to ${last.avg.toFixed(1)} ppm, range ${lo.toFixed(1)} to ${hi.toFixed(1)}`,
  );
  chart.replaceChildren(
    line,
    dot,
    label(yearOf(recent[0].date), 2, 'start'),
    label(`${lo.toFixed(0)}–${hi.toFixed(0)} ppm`, W / 2, 'middle'),
    label(yearOf(last.date), W - 2, 'end'),
  );
}

async function load() {
  try {
    const res = await dash.fetch(URL_WEEKLY, { cache: 3600 });
    if (!res.ok) {
      $('status').textContent = `NOAA answered ${res.status}`;
      return;
    }
    weeks = parse(await res.text());
    const last = weeks.at(-1);
    if (!last) {
      $('status').textContent = 'NOAA sent no readings';
      return;
    }
    $('ppm').textContent = last.avg.toFixed(2);
    $('week').textContent =
      `Week of ${new Date(last.date).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}`;
    $('d1').textContent = valid(last.y1) ? signed(last.avg - last.y1) : '–';
    $('d10').textContent = valid(last.y10) ? signed(last.avg - last.y10) : '–';
    draw();
    $('status').textContent = 'Source: NOAA Global Monitoring Laboratory';
  } catch (err) {
    $('status').textContent = failure(err);
  }
}

dash.onResize(() => draw());
dash.refresh(21600, load);
