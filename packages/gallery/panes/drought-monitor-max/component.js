// Up to ten years of the US Drought Monitor for a state: stacked category areas week by week, the
// contiguous US in drought, the DSCI, and this week against past weeks. NDMC data services, no key.
const API = 'https://usdmdataservices.unl.edu/api';
const SVG = 'http://www.w3.org/2000/svg';
const STATES =
  'AL01 AK02 AZ04 AR05 CA06 CO08 CT09 DE10 DC11 FL12 GA13 HI15 ID16 IL17 IN18 IA19 KS20 KY21 LA22 ME23 MD24 MA25 MI26 MN27 MS28 MO29 MT30 NE31 NV32 NH33 NJ34 NM35 NY36 NC37 ND38 OH39 OK40 OR41 PA42 RI44 SC45 SD46 TN47 TX48 UT49 VT50 VA51 WA53 WV54 WI55 WY56 PR72';
const NAMES =
  'Alabama,Alaska,Arizona,Arkansas,California,Colorado,Connecticut,Delaware,District of Columbia,Florida,Georgia,Hawaii,Idaho,Illinois,Indiana,Iowa,Kansas,Kentucky,Louisiana,Maine,Maryland,Massachusetts,Michigan,Minnesota,Mississippi,Missouri,Montana,Nebraska,Nevada,New Hampshire,New Jersey,New Mexico,New York,North Carolina,North Dakota,Ohio,Oklahoma,Oregon,Pennsylvania,Rhode Island,South Carolina,South Dakota,Tennessee,Texas,Utah,Vermont,Virginia,Washington,West Virginia,Wisconsin,Wyoming,Puerto Rico'.split(
    ',',
  );
const LIST = STATES.split(' ').map((s, i) => ({
  code: s.slice(0, 2),
  fips: s.slice(2),
  name: NAMES[i],
}));
const LEVELS = ['d0', 'd1', 'd2', 'd3', 'd4'];
const WEEK = 7 * 86400000;
const $ = (id) => document.getElementById(id);
const chart = $('chart');

/** @type {{ t: number, date: string, d0: number, d1: number, d2: number, d3: number, d4: number }[]} */
let weeks = [];
/** @type {Map<string, number>} */
let us = new Map();
/** @type {Map<string, number>} */
let dsci = new Map();
let years = 5;
let picked = '';
let problem = '';
let loadedFor = '';

function svg(name, attrs) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function el(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function findState(text) {
  const t = String(text ?? '')
    .trim()
    .toLowerCase();
  return LIST.find((s) => s.code.toLowerCase() === t || s.name.toLowerCase() === t);
}

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const pct = (v) =>
  Number.isFinite(v) ? `${v < 10 && v > 0 ? v.toFixed(1) : Math.round(v)}%` : '–';
const short = (date) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, {
    headers: { accept: 'application/json' },
    cache: 3600,
  });
  if (!res.ok) throw new Error(`The Drought Monitor answered ${res.status}.`);
  /** @type {any} */
  const json = await res.json();
  return Array.isArray(json) ? json : [];
}

function initialYears() {
  const n = Number.parseInt(String(dash.props.years ?? '5'), 10);
  return [1, 2, 5, 10].includes(n) ? n : 5;
}

async function load() {
  const state = findState(dash.props.state);
  if (!state) {
    $('state').textContent = 'Drought history';
    weeks = [];
    problem = 'Type a US state in settings, such as Texas or TX.';
    render();
    return;
  }
  $('state').textContent = `${state.name} drought`;
  if (loadedFor !== state.fips) picked = '';
  const end = Date.now();
  const range = `startdate=${day(end - 10 * 365.25 * 86400000)}&enddate=${day(end)}`;
  problem = '';
  try {
    const [rows, usRows, index] = await Promise.all([
      get(
        `/StateStatistics/GetDroughtSeverityStatisticsByAreaPercent?aoi=${state.fips}&${range}&statisticsType=1`,
      ),
      get(
        `/USStatistics/GetDroughtSeverityStatisticsByAreaPercent?aoi=us&${range}&statisticsType=1`,
      ),
      get(`/StateStatistics/GetDSCI?aoi=${state.fips}&${range}&statisticsType=1`),
    ]);
    weeks = rows
      .map((w) => {
        const date = String(w?.mapDate ?? '').slice(0, 10);
        return {
          date,
          t: Date.parse(`${date}T00:00:00Z`),
          d0: Number(w?.d0),
          d1: Number(w?.d1),
          d2: Number(w?.d2),
          d3: Number(w?.d3),
          d4: Number(w?.d4),
        };
      })
      .filter((w) => Number.isFinite(w.t) && LEVELS.every((k) => Number.isFinite(w[k])))
      .sort((a, b) => a.t - b.t);
    us = new Map(
      usRows
        .filter((w) => String(w?.areaOfInterest ?? 'CONUS') === 'CONUS')
        .map(
          (w) =>
            /** @type {[string, number]} */ ([
              String(w?.mapDate ?? '').slice(0, 10),
              Number(w?.d1),
            ]),
        )
        .filter(([, v]) => Number.isFinite(v)),
    );
    dsci = new Map(
      index
        .map(
          (w) =>
            /** @type {[string, number]} */ ([
              String(w?.mapDate ?? '').slice(0, 10),
              Number(w?.dsci),
            ]),
        )
        .filter(([, v]) => Number.isFinite(v)),
    );
    loadedFor = state.fips;
    if (weeks.length === 0) problem = 'The Drought Monitor has no maps for this state.';
  } catch (err) {
    dash.log('drought history failed:', err?.code ?? String(err));
    problem =
      err?.name === 'DashError'
        ? `Could not reach the Drought Monitor (${err.code}).`
        : String(err?.message ?? 'The Drought Monitor sent something unexpected.');
  }
  render();
}

function visible() {
  const last = weeks[weeks.length - 1]?.t ?? Date.now();
  const from = last - years * 365.25 * 86400000;
  return weeks.filter((w) => w.t >= from);
}

function drawChart(list) {
  chart.replaceChildren();
  $('axis').replaceChildren();
  if (list.length < 2) return;
  const t0 = list[0].t;
  const t1 = list[list.length - 1].t;
  const x = (t) => ((t - t0) / Math.max(1, t1 - t0)) * 600;
  const y = (v) => 200 - (Math.max(0, Math.min(100, v)) / 100) * 200;
  for (const v of [25, 50, 75])
    chart.append(svg('line', { class: 'mid', x1: 0, x2: 600, y1: y(v), y2: y(v) }));
  for (const k of LEVELS) {
    const pts = list.map((w) => `${x(w.t).toFixed(1)},${y(w[k]).toFixed(1)}`);
    chart.append(svg('polygon', { class: `a-${k}`, points: `0,200 ${pts.join(' ')} 600,200` }));
  }
  const usPts = list
    .filter((w) => us.has(w.date))
    .map((w) => `${x(w.t).toFixed(1)},${y(us.get(w.date) ?? 0).toFixed(1)}`);
  if (usPts.length > 1)
    chart.append(svg('polyline', { class: 'us-line', points: usPts.join(' ') }));
  const pick = list.find((w) => w.date === picked);
  if (pick)
    chart.append(svg('line', { class: 'cursor', x1: x(pick.t), x2: x(pick.t), y1: 0, y2: 200 }));
  const first = new Date(t0).getUTCFullYear() + 1;
  const last = new Date(t1).getUTCFullYear();
  const step = years >= 5 ? (years >= 10 ? 2 : 1) : 0;
  if (step > 0) {
    for (let yr = first; yr <= last; yr += step) {
      const pos = (x(Date.UTC(yr, 0, 1)) / 600) * 100;
      if (pos < 3 || pos > 97) continue;
      const s = el('span', String(yr));
      s.style.left = `${pos}%`;
      $('axis').append(s);
    }
  } else {
    for (let m = 0; m < years * 12; m += years === 1 ? 2 : 4) {
      const d = new Date(t0);
      const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m + 1, 1);
      const pos = (x(t) / 600) * 100;
      if (pos < 3 || pos > 97) continue;
      const s = el(
        'span',
        new Date(t).toLocaleDateString('en-US', {
          month: 'short',
          year: '2-digit',
          timeZone: 'UTC',
        }),
      );
      s.style.left = `${pos}%`;
      $('axis').append(s);
    }
  }
  const latest = list[list.length - 1];
  chart.setAttribute(
    'aria-label',
    `Weekly drought from ${short(list[0].date)} to ${short(latest.date)}; ${pct(latest.d1)} in drought now`,
  );
}

function drawReadout(list) {
  const r = $('readout');
  if (problem) {
    r.textContent = problem;
    return;
  }
  const w = list.find((x) => x.date === picked) ?? list[list.length - 1];
  if (!w) {
    r.textContent = 'Loading…';
    return;
  }
  const strong = document.createElement('strong');
  strong.textContent = `${pct(w.d1)} in drought`;
  const extra = [
    `D0+ ${pct(w.d0)}`,
    `D2+ ${pct(w.d2)}`,
    `D3+ ${pct(w.d3)}`,
    `D4 ${pct(w.d4)}`,
    dsci.has(w.date) ? `DSCI ${dsci.get(w.date)}` : '',
    us.has(w.date) ? `US ${pct(us.get(w.date))}` : '',
  ].filter(Boolean);
  r.replaceChildren(
    `${picked ? 'Week of' : 'This week,'} ${short(w.date)}: `,
    strong,
    ` · ${extra.join(' · ')}`,
  );
}

function drawTable() {
  const latest = weeks[weeks.length - 1];
  const at = (n) => {
    if (!latest) return undefined;
    const t = latest.t - n * WEEK;
    return weeks.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a), latest);
  };
  const cols = [0, 4, 13, 52].map(at);
  const rows = [
    ['In drought', (w) => pct(w.d1)],
    ['D3 or worse', (w) => pct(w.d3)],
    ['DSCI', (w) => (dsci.has(w.date) ? String(dsci.get(w.date)) : '–')],
    ['US in drought', (w) => (us.has(w.date) ? pct(us.get(w.date)) : '–')],
  ];
  $('rows').replaceChildren(
    ...rows.map(([name, f]) => {
      const tr = el('tr');
      tr.append(el('td', String(name)));
      for (const w of cols) tr.append(el('td', w && typeof f === 'function' ? f(w) : '–'));
      return tr;
    }),
  );
}

function render() {
  for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('[data-years]')
  ))
    b.setAttribute('aria-pressed', String(Number(b.dataset.years) === years));
  const list = visible();
  drawChart(list);
  drawReadout(list);
  drawTable();
}

chart.addEventListener('click', (e) => {
  const list = visible();
  if (list.length < 2) return;
  const box = chart.getBoundingClientRect();
  const f = box.width > 0 ? (e.clientX - box.left) / box.width : 1;
  const t = list[0].t + f * (list[list.length - 1].t - list[0].t);
  const w = list.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
  picked = picked === w.date ? '' : w.date;
  render();
});

for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('[data-years]')
))
  b.addEventListener('click', () => {
    years = Number(b.dataset.years) || 5;
    render();
  });

years = initialYears();
dash.refresh(21600, load);
dash.onProps(() => {
  years = initialYears();
  void load();
});
