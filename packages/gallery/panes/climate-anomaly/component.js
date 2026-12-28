// The latest global land and ocean temperature anomaly from NOAA NCEI's Climate at a Glance JSON
// (keyless), twice a day: the newest month, its rank among the same months since 1850, the rough
// difference from 1850-1900, and the last 24 months as bars.
const SVG = 'http://www.w3.org/2000/svg';
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const chart = $('chart');
let series = [];

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'NOAA took too long';
  return code ? `Could not load (${code})` : 'Could not load';
}

const deg = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)} °C`;

function ordinal(n) {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
}

function draw() {
  const recent = series.slice(-24);
  if (recent.length === 0) return;
  const W = Math.round(chart.clientWidth) || 300;
  const H = Math.round(chart.clientHeight) || 70;
  const top = Math.max(0.1, ...recent.map((r) => Math.abs(r.v)));
  const allPositive = recent.every((r) => r.v >= 0);
  const zero = allPositive ? H - 14 : (H - 14) / 2;
  const scale = allPositive ? H - 18 : (H - 18) / 2;
  const bw = W / recent.length;
  /** @type {Element[]} */
  const parts = recent.map((r, i) => {
    const h = (scale * Math.abs(r.v)) / top;
    const rect = document.createElementNS(SVG, 'rect');
    rect.setAttribute('x', String(i * bw + 1));
    rect.setAttribute('y', String(r.v >= 0 ? zero - h : zero));
    rect.setAttribute('width', String(Math.max(1, bw - 2)));
    rect.setAttribute('height', String(Math.max(0.5, h)));
    rect.setAttribute(
      'fill',
      i === recent.length - 1 ? '#c9f24d' : r.v >= 0 ? '#e3f7a8' : '#d5d9df',
    );
    rect.setAttribute('stroke', '#1a1c1f');
    rect.setAttribute('stroke-width', '0.5');
    const tip = document.createElementNS(SVG, 'title');
    tip.textContent = `${MONTHS[r.m - 1]} ${r.y}: ${deg(r.v)}`;
    rect.append(tip);
    return rect;
  });
  const label = (text, x, anchor) => {
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(x));
    t.setAttribute('y', String(H - 2));
    t.setAttribute('text-anchor', anchor);
    t.textContent = text;
    return t;
  };
  const first = recent[0];
  const last = recent.at(-1);
  parts.push(
    label(`${MONTHS[first.m - 1].slice(0, 3)} ${first.y}`, 0, 'start'),
    label(`${MONTHS[last.m - 1].slice(0, 3)} ${last.y}`, W, 'end'),
  );
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  chart.setAttribute(
    'aria-label',
    `Monthly anomalies from ${MONTHS[first.m - 1]} ${first.y} (${deg(first.v)}) to ${MONTHS[last.m - 1]} ${last.y} (${deg(last.v)})`,
  );
  chart.replaceChildren(...parts);
}

async function load() {
  const year = new Date().getUTCFullYear();
  const url = (y) =>
    `https://www.ncei.noaa.gov/access/monitoring/climate-at-a-glance/global/time-series/globe/tavg/land_ocean/1/0/1850-${y}/data.json`;
  try {
    let res = await dash.fetch(url(year), { cache: 3600 });
    // Early in January the new year may have no data yet.
    if (res.status === 404) res = await dash.fetch(url(year - 1), { cache: 3600 });
    if (!res.ok) {
      $('status').textContent = `NOAA answered ${res.status}`;
      return;
    }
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
    const last = series.at(-1);
    if (!last) {
      $('status').textContent = 'NOAA sent no readings';
      return;
    }
    $('anomaly').textContent = deg(last.v);
    $('month').textContent = `${MONTHS[last.m - 1]} ${last.y}, on the 1901–2000 average`;
    const same = series.filter((r) => r.m === last.m);
    const rank = same.filter((r) => r.v > last.v).length + 1;
    const early = series.filter((r) => r.y <= 1900);
    const offset = early.reduce((s, r) => s + r.v, 0) / Math.max(1, early.length);
    const rankEl = $('rank');
    const b = document.createElement('b');
    b.textContent = rank === 1 ? 'Warmest' : `${ordinal(rank)} warmest`;
    rankEl.replaceChildren(
      b,
      ` ${MONTHS[last.m - 1]} of ${same.length}`,
      early.length ? ` · about ${deg(last.v - offset)} on 1850–1900` : '',
    );
    draw();
    $('status').textContent = 'Source: NOAA NCEI Climate at a Glance';
  } catch (err) {
    $('status').textContent = failure(err);
  }
}

dash.onResize(() => draw());
dash.refresh(43200, load);
