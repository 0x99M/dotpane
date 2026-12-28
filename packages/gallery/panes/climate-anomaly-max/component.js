// NOAA NCEI's Climate at a Glance monthly temperature anomalies (keyless) for a region and surface,
// twice a day: yearly bars with a 10-year average, warming stripes, this year month by month
// against the five before it and the record, plus rank and trend tiles. One call per series.
const SVG = 'http://www.w3.org/2000/svg';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const REGIONS = { World: 'globe', 'Northern Hemisphere': 'nhem', 'Southern Hemisphere': 'shem' };
const SURFACES = { 'Land and ocean': 'land_ocean', Land: 'land', Ocean: 'ocean' };

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const chart = $('chart');
const region = /** @type {HTMLSelectElement} */ ($('region'));
const surface = /** @type {HTMLSelectElement} */ ($('surface'));
let view = 'years';
let series = [];

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'NOAA took too long';
  if (err instanceof Error && !code) return err.message;
  return code ? `Could not load (${code})` : 'Could not load';
}

const deg = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)} °C`;
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

function ordinal(n) {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
}

function el(name, attrs = {}, text) {
  const e = /** @type {SVGElement} */ (document.createElementNS(SVG, name));
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = String(text);
  return e;
}

/** Yearly means; a year with fewer than 12 months is marked partial. */
function years() {
  const by = new Map();
  for (const r of series) by.set(r.y, [...(by.get(r.y) ?? []), r.v]);
  return [...by].map(([y, v]) => ({ y, v: mean(v), n: v.length }));
}

function stripeColor(t) {
  // t from -1 (cool) to 1 (warm): blue, through near white, to red.
  const cool = [59, 111, 182];
  const mid = [247, 247, 247];
  const warm = [192, 57, 43];
  const [a, b, k] = t < 0 ? [mid, cool, -t] : [mid, warm, t];
  return `rgb(${a.map((c, i) => Math.round(c + (b[i] - c) * Math.min(1, k))).join(',')})`;
}

function drawYears(W, H, stripes) {
  const ys = years();
  const pad = { l: stripes ? 0 : 36, b: 14, t: 6 };
  const bw = (W - pad.l) / ys.length;
  const vals = ys.map((y) => y.v);
  const lo = Math.min(0, ...vals);
  const hi = Math.max(0, ...vals);
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - (v - lo) / Math.max(0.1, hi - lo));
  const spread = Math.max(Math.abs(lo), Math.abs(hi));
  const parts = [];
  ys.forEach((d, i) => {
    const x = pad.l + i * bw;
    const r = stripes
      ? el('rect', { x, y: 0, width: bw + 0.4, height: H - pad.b, fill: stripeColor(d.v / spread) })
      : el('rect', {
          x: x + 0.2,
          y: Math.min(y(0), y(d.v)),
          width: Math.max(0.6, bw - 0.4),
          height: Math.max(0.5, Math.abs(y(d.v) - y(0))),
          fill: d.n < 12 ? '#e3f7a8' : d.v >= 0 ? '#c9f24d' : '#9aa1ab',
          stroke: '#1a1c1f',
          'stroke-width': bw > 4 ? 0.3 : 0,
        });
    r.append(el('title', {}, `${d.y}${d.n < 12 ? ` (${d.n} months)` : ''}: ${deg(d.v)}`));
    parts.push(r);
  });
  if (!stripes) {
    const full = ys.filter((d) => d.n === 12);
    const avg = full
      .map((d, i) =>
        i >= 9 ? { y: d.y, v: mean(full.slice(i - 9, i + 1).map((x) => x.v)) } : null,
      )
      .filter((d) => d !== null);
    const xOf = (yr) => pad.l + (yr - ys[0].y + 0.5) * bw;
    parts.push(
      el('line', { x1: pad.l, x2: W, y1: y(0), y2: y(0), stroke: '#1a1c1f', 'stroke-width': 0.6 }),
      el('path', {
        d: avg
          .map((d, i) => `${i ? 'L' : 'M'}${xOf(d.y).toFixed(1)},${y(d.v).toFixed(1)}`)
          .join(''),
        fill: 'none',
        stroke: '#1a1c1f',
        'stroke-width': 1.6,
      }),
      el('text', { x: pad.l - 4, y: y(hi) + 8, 'text-anchor': 'end' }, deg(hi).replace(' °C', '')),
      el('text', { x: pad.l - 4, y: y(lo), 'text-anchor': 'end' }, deg(lo).replace(' °C', '')),
    );
  }
  parts.push(
    el('text', { x: pad.l, y: H - 2 }, ys[0].y),
    el('text', { x: W, y: H - 2, 'text-anchor': 'end' }, ys.at(-1)?.y),
  );
  $('legend').textContent = stripes
    ? 'Each stripe is one year, blue cooler and red warmer than the 1901–2000 average.'
    : 'Yearly average against 1901–2000; the line is the 10-year average, the pale bar a year in progress.';
  return parts;
}

function drawMonths(W, H) {
  const pad = { l: 36, b: 14, t: 6 };
  const latest = series.at(-1)?.y ?? 0;
  const shown = [latest - 5, latest - 4, latest - 3, latest - 2, latest - 1, latest];
  const record = MON.map((_, m) =>
    Math.max(...series.filter((r) => r.m === m + 1 && r.y < latest).map((r) => r.v)),
  );
  const vals = [
    ...series.filter((r) => shown.includes(r.y)).map((r) => r.v),
    ...record.filter(Number.isFinite),
  ];
  const lo = Math.min(0, ...vals);
  const hi = Math.max(...vals);
  const x = (m) => pad.l + ((W - pad.l - 6) * (m - 1)) / 11;
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - (v - lo) / Math.max(0.1, hi - lo));
  const path = (rows) =>
    rows.map((r, i) => `${i ? 'L' : 'M'}${x(r.m).toFixed(1)},${y(r.v).toFixed(1)}`).join('');
  const parts = [el('line', { x1: pad.l, x2: W, y1: y(0), y2: y(0), stroke: '#d5d9df' })];
  parts.push(
    el('path', {
      d: path(record.map((v, i) => ({ m: i + 1, v })).filter((r) => Number.isFinite(r.v))),
      fill: 'none',
      stroke: '#1a1c1f',
      'stroke-dasharray': '3 3',
    }),
  );
  for (const yr of shown) {
    const rows = series.filter((r) => r.y === yr);
    const now = yr === latest;
    parts.push(
      el('path', {
        d: path(rows),
        fill: 'none',
        stroke: now ? '#1a1c1f' : '#b8bec7',
        'stroke-width': now ? 2.4 : 1.2,
      }),
    );
    if (now)
      for (const r of rows) {
        const dot = el('circle', {
          cx: x(r.m),
          cy: y(r.v),
          r: 3.5,
          fill: '#c9f24d',
          stroke: '#1a1c1f',
        });
        dot.append(el('title', {}, `${MON[r.m - 1]} ${r.y}: ${deg(r.v)}`));
        parts.push(dot);
      }
  }
  MON.forEach((m, i) => {
    if (W > 300 || i % 2 === 0)
      parts.push(el('text', { x: x(i + 1), y: H - 2, 'text-anchor': 'middle' }, m));
  });
  parts.push(
    el('text', { x: pad.l - 4, y: y(hi) + 8, 'text-anchor': 'end' }, deg(hi).replace(' °C', '')),
    el('text', { x: pad.l - 4, y: y(lo), 'text-anchor': 'end' }, deg(lo).replace(' °C', '')),
  );
  $('legend').textContent =
    `${latest} in black with dots, ${latest - 5}–${latest - 1} in grey, the dashed line the warmest each month before ${latest}.`;
  return parts;
}

function draw() {
  if (series.length === 0) return;
  const W = Math.round(chart.clientWidth) || 420;
  const H = Math.round(chart.clientHeight) || 160;
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const parts = view === 'months' ? drawMonths(W, H) : drawYears(W, H, view === 'stripes');
  chart.setAttribute(
    'aria-label',
    `${region.selectedOptions[0]?.textContent ?? ''} ${surface.selectedOptions[0]?.textContent ?? ''} temperature anomalies, ${view}`,
  );
  chart.replaceChildren(...parts);
  document
    .querySelectorAll('[data-view]')
    .forEach((b) => b.setAttribute('aria-selected', String(b.getAttribute('data-view') === view)));
}

function tiles() {
  const last = series.at(-1);
  if (!last) return;
  const same = series.filter((r) => r.m === last.m);
  const rank = same.filter((r) => r.v > last.v).length + 1;
  const ys = years();
  const full = ys.filter((d) => d.n === 12);
  const warmest = full.reduce((a, b) => (b.v > a.v ? b : a));
  const lastFull = full.at(-1);
  const ytd = ys.at(-1);
  const ytdRank =
    ytd && ytd.n < 12
      ? ys.filter(
          (d) =>
            d.y !== ytd.y &&
            mean(series.filter((r) => r.y === d.y && r.m <= ytd.n).map((r) => r.v)) > ytd.v,
        ).length + 1
      : 0;
  const recent = full.slice(-50);
  const mx = mean(recent.map((d) => d.y));
  const my = mean(recent.map((d) => d.v));
  const slope =
    recent.reduce((s, d) => s + (d.y - mx) * (d.v - my), 0) /
    recent.reduce((s, d) => s + (d.y - mx) ** 2, 0);
  const list = [
    [
      deg(last.v),
      `${MON[last.m - 1]} ${last.y}, ${rank === 1 ? 'warmest' : `${ordinal(rank)} warmest`} of ${same.length}`,
    ],
    [deg(warmest.v), `warmest year, ${warmest.y}`],
    lastFull
      ? [
          deg(lastFull.v),
          `${lastFull.y}, ${ordinal(full.filter((d) => d.v > lastFull.v).length + 1)} warmest`,
        ]
      : null,
    ytd && ytd.n < 12 ? [deg(ytd.v), `${ytd.y} so far, ${ordinal(ytdRank)} warmest start`] : null,
    Number.isFinite(slope)
      ? [
          `${slope >= 0 ? '+' : '−'}${Math.abs(slope * 10).toFixed(2)} °C`,
          'per decade, last 50 years',
        ]
      : null,
  ].filter((t) => t !== null);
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

async function load() {
  const year = new Date().getUTCFullYear();
  const url = (y) =>
    `https://www.ncei.noaa.gov/access/monitoring/climate-at-a-glance/global/time-series/${region.value}/tavg/${surface.value}/1/0/1850-${y}/data.json`;
  $('status').textContent = 'Loading…';
  try {
    let res = await dash.fetch(url(year), { cache: 3600 });
    // Early in January the new year may have no data yet.
    if (res.status === 404) res = await dash.fetch(url(year - 1), { cache: 3600 });
    if (!res.ok) throw new Error(`NOAA answered ${res.status}`);
    /** @type {any} */
    const data = await res.json();
    series = Object.entries(data?.data ?? {})
      .map(([k, v]) => ({
        y: Number(k.slice(0, 4)),
        m: Number(k.slice(4, 6)),
        v: Number(v?.departure ?? v?.anomaly),
      }))
      .filter((r) => r.y >= 1850 && r.m >= 1 && r.m <= 12 && Number.isFinite(r.v))
      .sort((a, b) => a.y - b.y || a.m - b.m);
    if (series.length < 24) throw new Error('NOAA sent too few readings');
    tiles();
    draw();
    $('status').textContent =
      `Source: NOAA NCEI Climate at a Glance, ${String(data?.description?.title ?? 'temperature anomalies')}`;
  } catch (err) {
    $('status').textContent = failure(err);
  }
}

function readProps(props) {
  region.value = REGIONS[String(props.region)] ?? 'globe';
  surface.value = SURFACES[String(props.surface)] ?? 'land_ocean';
}

region.addEventListener('change', () => void load());
surface.addEventListener('change', () => void load());
document.querySelectorAll('[data-view]').forEach((b) =>
  b.addEventListener('click', () => {
    view = String(b.getAttribute('data-view'));
    draw();
  }),
);
readProps(dash.props);
dash.onProps((props) => {
  readProps(props);
  void load();
});
dash.onResize(() => draw());
dash.refresh(43200, load);
