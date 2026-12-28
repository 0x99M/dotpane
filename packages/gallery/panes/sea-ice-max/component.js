// Sea ice from NSIDC's public Sea Ice Service: this year's daily extent against last year, a picked
// year and the 1981–2010 average, plus last month's anomaly in every year since 1979.
const API = 'https://nsidc.org/api/seaiceservice';
const SVG = 'http://www.w3.org/2000/svg';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG = [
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
const $ = (id) => document.getElementById(id);

let hemi = 'north';

function svg(name, attrs) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { cache: 3600 });
  if (!res.ok) throw new Error(`NSIDC answered ${res.status}.`);
  /** @type {any} */
  const json = await res.json();
  return json && typeof json === 'object' ? json : {};
}

/** {"1": 12.3, …} → [{ d: 1, v: 12.3 }, …] without gaps or bad values. */
function series(obj) {
  return Object.entries(obj)
    .map(([k, v]) => ({ d: Number(k), v: v === null ? NaN : Number(v) }))
    .filter(
      (p) => Number.isInteger(p.d) && p.d >= 1 && p.d <= 366 && Number.isFinite(p.v) && p.v > 0,
    )
    .sort((a, b) => a.d - b.d);
}

function signed(v, digits = 2) {
  return Number.isFinite(v) ? `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(digits)}` : '–';
}

function compareYear(thisYear) {
  const n = Math.round(Number(dash.props.compareYear));
  return Number.isFinite(n) && n >= 1979 && n < thisYear - 1 ? n : 2012;
}

async function load() {
  const thisYear = new Date().getUTCFullYear();
  const lastYear = thisYear - 1;
  const cmp = compareYear(thisYear);
  const month = new Date().getUTCMonth() === 0 ? 12 : new Date().getUTCMonth();
  const h = hemi;
  for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('[data-h]')
  ))
    b.setAttribute('aria-pressed', String(b.dataset.h === h));
  $('title').textContent = h === 'south' ? 'Antarctic sea ice' : 'Arctic sea ice';
  try {
    const [now, last, other, mean, anomaly] = await Promise.all([
      get(`/extent/${h}/filled_averaged_data/${thisYear}?index=doy`),
      get(`/extent/${h}/filled_averaged_data/${lastYear}?index=doy`),
      get(`/extent/${h}/filled_averaged_data/${cmp}?index=doy`),
      get(`/extent/${h}/mean/?start_year=1981&end_year=2010`),
      get(`/monthly/extent/${h}/anomaly/${month}?start_year=1979&end_year=${thisYear}`),
    ]);
    if (h !== hemi) return;
    const lines = {
      this: series(now),
      last: series(last),
      cmp: series(other),
      mean: series(mean),
    };
    if (lines.this.length === 0 && lines.mean.length === 0)
      throw new Error('NSIDC has no extent figures right now.');
    say('');
    drawStats(lines, thisYear, lastYear, cmp);
    drawYears(lines, thisYear, lastYear, cmp);
    drawBars(anomaly, month);
  } catch (err) {
    dash.log('sea ice years failed:', err?.code ?? String(err));
    say(
      err?.name === 'DashError'
        ? `Could not reach NSIDC (${err.code}).`
        : String(err?.message ?? 'NSIDC sent something unexpected.'),
    );
  }
}

function drawStats(lines, thisYear, lastYear, cmp) {
  const latest = lines.this[lines.this.length - 1];
  const at = (list, d) => list.find((p) => p.d === d)?.v ?? NaN;
  if (!latest) {
    for (const id of ['today', 'vsMean', 'vsLast', 'vsCmp']) $(id).textContent = '–';
    return;
  }
  const date = new Date(Date.UTC(thisYear, 0, latest.d));
  $('todayLabel').textContent = `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${thisYear}`;
  $('today').textContent = `${latest.v.toFixed(2)} M km²`;
  const mean = at(lines.mean, latest.d);
  $('vsMean').textContent = Number.isFinite(mean)
    ? `${signed(latest.v - mean)} (${signed(((latest.v - mean) / mean) * 100, 1)}%)`
    : '–';
  $('lastLabel').textContent = `vs ${lastYear}`;
  $('vsLast').textContent = signed(latest.v - at(lines.last, latest.d));
  $('cmpLabel').textContent = `vs ${cmp}`;
  $('vsCmp').textContent = signed(latest.v - at(lines.cmp, latest.d));
}

function drawYears(lines, thisYear, lastYear, cmp) {
  const chart = $('years');
  chart.replaceChildren();
  const all = [...lines.this, ...lines.last, ...lines.cmp, ...lines.mean].map((p) => p.v);
  if (all.length === 0) return;
  const lo = Math.floor(Math.min(...all));
  const hi = Math.ceil(Math.max(...all));
  $('ymax').textContent = `${hi} M km²`;
  const x = (d) => ((d - 1) / 365) * 600;
  const y = (v) => 198 - ((v - lo) / Math.max(1, hi - lo)) * 192;
  const path = (list) => list.map((p) => `${x(p.d).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  for (const [key, cls] of [
    ['mean', 'l-mean'],
    ['cmp', 'l-cmp'],
    ['last', 'l-last'],
    ['this', 'l-this'],
  ])
    if (lines[key].length > 1)
      chart.append(svg('polyline', { class: cls, points: path(lines[key]) }));
  const latest = lines.this[lines.this.length - 1];
  if (latest) {
    const px = x(latest.d).toFixed(1);
    const py = y(latest.v).toFixed(1);
    chart.append(svg('line', { class: 'today', x1: px, x2: px, y1: py, y2: py }));
  }
  chart.setAttribute(
    'aria-label',
    `Daily sea ice extent in ${thisYear}, ${lastYear} and ${cmp} against the 1981–2010 average, between ${lo} and ${hi} million square kilometres`,
  );
  const axis = $('axis');
  axis.replaceChildren(
    ...MONTHS.map((m, i) => {
      const s = el('span', '', m);
      s.style.left = `${((Date.UTC(2001, i, 15) - Date.UTC(2001, 0, 1)) / (365 * 86400000)) * 100}%`;
      return s;
    }),
  );
  $('legend').replaceChildren(
    ...[
      ['k-this', String(thisYear)],
      ['k-last', String(lastYear)],
      ['k-cmp', String(cmp)],
      ['k-mean', '1981–2010 average'],
    ].map(([k, name]) => {
      const li = el('li');
      li.append(el('i', k), name);
      return li;
    }),
  );
}

function drawBars(anomaly, month) {
  const bars = $('bars');
  bars.replaceChildren();
  const years = Object.entries(anomaly)
    .map(([y, v]) => ({ y: Number(y), v: v === null ? NaN : Number(v) }))
    .filter((p) => Number.isInteger(p.y) && Number.isFinite(p.v))
    .sort((a, b) => a.y - b.y);
  if (years.length === 0) {
    $('barsTitle').textContent = '';
    return;
  }
  const max = Math.max(0.5, ...years.map((p) => Math.abs(p.v)));
  const w = 600 / years.length;
  const mid = 35;
  bars.append(svg('line', { class: 'zero', x1: 0, x2: 600, y1: mid, y2: mid }));
  years.forEach((p, i) => {
    const h = (Math.abs(p.v) / max) * 33;
    const r = svg('rect', {
      class: p.v >= 0 ? 'pos' : 'neg',
      x: (i * w + w * 0.15).toFixed(1),
      y: (p.v >= 0 ? mid - h : mid).toFixed(1),
      width: (w * 0.7).toFixed(1),
      height: Math.max(0.5, h).toFixed(1),
    });
    const t = svg('title', {});
    t.textContent = `${p.y}: ${signed(p.v)} M km²`;
    r.append(t);
    bars.append(r);
  });
  const lowest = years.reduce((a, b) => (b.v < a.v ? b : a));
  $('barsTitle').textContent =
    `${LONG[month - 1]} extent vs 1981–2010, ${years[0].y}–${years[years.length - 1].y} · lowest ${lowest.y} (${signed(lowest.v)} M km²)`;
  bars.setAttribute(
    'aria-label',
    `${LONG[month - 1]} sea ice extent anomaly for each year from ${years[0].y} to ${years[years.length - 1].y}`,
  );
}

for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('[data-h]')
))
  b.addEventListener('click', () => {
    hemi = b.dataset.h === 'south' ? 'south' : 'north';
    void load();
  });

hemi = dash.props.hemisphere === 'Antarctic' ? 'south' : 'north';
dash.refresh(21600, load);
dash.onProps(() => {
  hemi = dash.props.hemisphere === 'Antarctic' ? 'south' : 'north';
  void load();
});
