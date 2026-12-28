// The Mauna Loa CO2 record from NOAA GML's public CSV files (keyless), every 6 hours: monthly
// averages and the deseasonalized trend since 1958 with a range switch and a pointer readout,
// the yearly growth as bars with decade averages, and record and milestone tiles.
const BASE = 'https://gml.noaa.gov/webdata/ccgg/trends/co2/';
const SVG = 'http://www.w3.org/2000/svg';

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const chart = $('chart');
const growthChart = $('growth');
let months = [];
let growth = [];
let range = 'all';
let hover = -1;

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'NOAA took too long';
  if (err instanceof Error && !code) return err.message;
  return code ? `Could not load (${code})` : 'Could not load';
}

async function csv(file) {
  const res = await dash.fetch(`${BASE}${file}`, { cache: 3600 });
  if (!res.ok) throw new Error(`NOAA answered ${res.status}`);
  return (await res.text())
    .split('\n')
    .filter((line) => /^\d{4},/u.test(line))
    .map((line) => line.split(',').map(Number));
}

const monthName = (m) =>
  new Date(Date.UTC(m.y, m.m - 1, 1)).toLocaleDateString([], {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

function el(name, attrs = {}, text) {
  const e = /** @type {SVGElement} */ (document.createElementNS(SVG, name));
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = String(text);
  return e;
}

function shown() {
  if (range === 'all') return months;
  return months.slice(-(Number(range) * 12));
}

function drawMain() {
  const data = shown();
  if (data.length < 2) return;
  const W = Math.round(chart.clientWidth) || 420;
  const H = Math.round(chart.clientHeight) || 150;
  const pad = { l: 30, r: 6, t: 6, b: 14 };
  const vals = data.flatMap((d) => [d.avg, d.trend].filter((v) => v > 0));
  const lo = Math.floor(Math.min(...vals));
  const hi = Math.ceil(Math.max(...vals));
  const x = (i) => pad.l + ((W - pad.l - pad.r) * i) / (data.length - 1);
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - (v - lo) / Math.max(1, hi - lo));
  const line = (key) =>
    data
      .map((d, i) =>
        d[key] > 0
          ? `${i && data[i - 1][key] > 0 ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`
          : '',
      )
      .join('');
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const parts = [
    el('line', { x1: pad.l, x2: W - pad.r, y1: y(lo), y2: y(lo), stroke: '#d5d9df' }),
    el('text', { x: pad.l - 4, y: y(hi) + 8, 'text-anchor': 'end' }, hi),
    el('text', { x: pad.l - 4, y: y(lo), 'text-anchor': 'end' }, lo),
    el('text', { x: pad.l, y: H - 2 }, data[0].y),
    el('text', { x: W - pad.r, y: H - 2, 'text-anchor': 'end' }, data.at(-1)?.y),
    el('path', {
      d: line('avg'),
      fill: 'none',
      stroke: '#1a1c1f',
      'stroke-width': range === 'all' ? 0.8 : 1.4,
    }),
    el('path', {
      d: line('trend'),
      fill: 'none',
      stroke: '#3f5800',
      'stroke-width': 2,
      'stroke-dasharray': range === 'all' ? '' : '5 3',
    }),
  ];
  const at = hover >= 0 && hover < data.length ? hover : data.length - 1;
  const d = data[at];
  parts.push(
    el('line', {
      x1: x(at),
      x2: x(at),
      y1: pad.t,
      y2: H - pad.b,
      stroke: '#9aa1ab',
      'stroke-dasharray': '2 2',
    }),
    el('circle', { cx: x(at), cy: y(d.avg), r: 4, fill: '#c9f24d', stroke: '#1a1c1f' }),
  );
  $('readout').textContent =
    `${monthName(d)}: ${d.avg.toFixed(2)} ppm${d.trend > 0 ? ` · trend ${d.trend.toFixed(2)}` : ''}`;
  chart.setAttribute(
    'aria-label',
    `Monthly CO2 at Mauna Loa from ${monthName(data[0])} (${data[0].avg.toFixed(1)} ppm) to ${monthName(data.at(-1))} (${data.at(-1).avg.toFixed(1)} ppm)`,
  );
  chart.replaceChildren(...parts);
}

function drawGrowth() {
  if (growth.length === 0) return;
  const W = Math.round(growthChart.clientWidth) || 420;
  const H = Math.round(growthChart.clientHeight) || 80;
  const top = Math.max(...growth.map((g) => g.inc));
  const bw = (W - 30) / growth.length;
  const parts = [el('text', { x: 26, y: 10, 'text-anchor': 'end' }, top.toFixed(1))];
  growth.forEach((g, i) => {
    const h = ((H - 16) * Math.max(0, g.inc)) / top;
    const r = el('rect', {
      x: 30 + i * bw + 0.5,
      y: H - 12 - h,
      width: Math.max(1, bw - 1),
      height: h,
      fill: i === growth.length - 1 ? '#e3f7a8' : '#c9f24d',
      stroke: '#1a1c1f',
      'stroke-width': 0.4,
    });
    r.append(el('title', {}, `${g.y}: +${g.inc.toFixed(2)} ppm`));
    parts.push(r);
  });
  parts.push(
    el('text', { x: 30, y: H - 1 }, growth[0].y),
    el('text', { x: W, y: H - 1, 'text-anchor': 'end' }, growth.at(-1)?.y),
  );
  growthChart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const best = growth.reduce((a, b) => (b.inc > a.inc ? b : a));
  growthChart.setAttribute(
    'aria-label',
    `Yearly CO2 growth from ${growth[0].y} to ${growth.at(-1)?.y}; the largest was ${best.inc.toFixed(2)} ppm in ${best.y}`,
  );
  growthChart.replaceChildren(...parts);
  const decades = new Map();
  for (const g of growth) {
    const dec = Math.floor(g.y / 10) * 10;
    decades.set(dec, [...(decades.get(dec) ?? []), g.inc]);
  }
  $('decades').textContent = [...decades]
    .slice(-4)
    .map(([dec, v]) => `${dec}s ${(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2)}`)
    .join(' · ');
}

function tiles() {
  const last = months.at(-1);
  if (!last) return;
  const ago = months.find((m) => m.y === last.y - 1 && m.m === last.m);
  const high = months.reduce((a, b) => (b.avg > a.avg ? b : a));
  const mark = Math.floor(Math.max(...months.map((m) => m.trend)) / 25) * 25;
  const first = months.find((m) => m.trend >= mark);
  const list = [
    [last.avg.toFixed(2), `${monthName(last)}, ppm`],
    [
      ago ? `${last.avg >= ago.avg ? '+' : '−'}${Math.abs(last.avg - ago.avg).toFixed(2)}` : '–',
      'on a year before',
    ],
    [high.avg.toFixed(2), `highest month, ${monthName(high)}`],
    [first ? monthName(first) : '–', `trend first above ${mark} ppm`],
    [months[0].avg.toFixed(2), `${monthName(months[0])}, first month`],
  ];
  $('tiles').replaceChildren(
    ...list.map(([value, label]) => {
      const t = document.createElement('div');
      t.className = 'tile';
      const b = document.createElement('b');
      b.textContent = value;
      const s = document.createElement('span');
      s.textContent = label;
      t.append(b, s);
      return t;
    }),
  );
}

function render() {
  document
    .querySelectorAll('[data-range]')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute('data-range') === range)));
  drawMain();
  drawGrowth();
}

async function load() {
  try {
    const [m, g] = [await csv('co2_mm_mlo.csv'), await csv('co2_gr_mlo.csv')];
    months = m
      .map(([y, mo, , avg, trend]) => ({ y, m: mo, avg, trend }))
      .filter((r) => Number.isFinite(r.y) && r.avg > 0);
    growth = g
      .map(([y, inc]) => ({ y, inc }))
      .filter((r) => Number.isFinite(r.y) && Number.isFinite(r.inc));
    if (months.length === 0) throw new Error('NOAA sent no readings');
    tiles();
    render();
    $('status').textContent = 'Source: NOAA Global Monitoring Laboratory, Mauna Loa Observatory';
  } catch (err) {
    $('status').textContent = failure(err);
  }
}

document.querySelectorAll('[data-range]').forEach((b) =>
  b.addEventListener('click', () => {
    range = String(b.getAttribute('data-range'));
    hover = -1;
    render();
  }),
);
chart.addEventListener('pointermove', (e) => {
  const data = shown();
  const box = chart.getBoundingClientRect();
  if (!box.width || data.length < 2) return;
  const W = box.width;
  const ev = /** @type {PointerEvent} */ (e);
  const i = Math.round(((ev.clientX - box.left - 30) / (W - 36)) * (data.length - 1));
  hover = Math.max(0, Math.min(data.length - 1, i));
  drawMain();
});
chart.addEventListener('pointerleave', () => {
  hover = -1;
  drawMain();
});

const start = String(dash.props.range ?? '');
range = start === 'Last 10 years' ? '10' : start === 'Last 2 years' ? '2' : 'all';
dash.onProps((props) => {
  const r = String(props.range ?? '');
  range = r === 'Last 10 years' ? '10' : r === 'Last 2 years' ? '2' : 'all';
  render();
});
dash.onResize(() => render());
dash.refresh(21600, load);
