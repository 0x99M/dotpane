// US federal debt from the Treasury's keyless Fiscal Data API. Hourly: the last year of Debt to
// the Penny. Daily (kept in dash.storage): 20 years of it at one point a week, the Monthly
// Statement of the Public Debt by security type, and five years of average interest rates.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const API = 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service';
const SVG = 'http://www.w3.org/2000/svg';
const DAY_MS = 86_400_000;
const DAY = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const MONTH = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const RANGES = { '1Y': 1, '5Y': 5, '10Y': 10, '20Y': 20 };
const RATE_SERIES = [
  { name: 'Total Marketable', label: 'All marketable', color: '#1a1c1f', width: 2.5 },
  { name: 'Treasury Bills', label: 'Bills', color: '#3f5800', width: 1.5 },
  { name: 'Treasury Notes', label: 'Notes', color: '#8a5a00', width: 1.5 },
  { name: 'Treasury Bonds', label: 'Bonds', color: '#3b5bdb', width: 1.5 },
  {
    name: 'Treasury Inflation-Protected Securities (TIPS)',
    label: 'TIPS',
    color: '#b3261e',
    width: 1.5,
  },
  {
    name: 'Treasury Floating Rate Notes (FRN)',
    label: 'Floating rate notes',
    color: '#7a7f87',
    width: 1.5,
  },
];

let view = 'Debt';
let range = '10Y';
/** Daily points of the last year, newest last: [ms, total, public] in dollars. */
let recent = [];
/** @type {{ at: string, rows: [string, number, number][] } | null} weekly points in billions */
let history = null;
/** @type {{ at: string, rows: any[] } | null} */
let mspd = null;
/** @type {{ at: string, series: Record<string, [string, number][]> } | null} */
let rates = null;

const ms = (s) => new Date(`${s}T00:00:00Z`).getTime();
const num = (s) => (typeof s === 'string' && s.trim() !== '' ? Number(s) : NaN);
/** @returns {HTMLButtonElement[]} */
const buttons = (attr) =>
  [...document.querySelectorAll(`button[${attr}]`)].map(
    (b) => /** @type {HTMLButtonElement} */ (b),
  );
const today = () => new Date().toISOString().slice(0, 10);
const iso = (days) => new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10);

function money(v) {
  if (!Number.isFinite(v)) return '–';
  const abs = Math.abs(v);
  const [div, word] =
    abs >= 1e12 ? [1e12, 'trillion'] : abs >= 1e9 ? [1e9, 'billion'] : [1e6, 'million'];
  const digits = abs / div >= 100 ? 0 : abs / div >= 10 ? 1 : 2;
  return `$${(abs / div).toFixed(digits)} ${word}`;
}

const signed = (v) => (Number.isFinite(v) ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${money(v)}` : '–');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

function errorText(err) {
  if (err.status) return `Fiscal Data answered ${err.status} — trying again within the hour`;
  if (err.code === 'RATE_LIMITED' || err.code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (err.code === 'PROXY_TIMEOUT') return 'Fiscal Data took too long — trying again soon';
  return err.code ? `Fiscal Data call failed (${err.code})` : 'Could not read the Treasury data';
}

/** @returns {Promise<any[]>} */
async function rows(path) {
  const res = await dash.fetch(`${API}${path}`, { cache: 3600 });
  if (!res.ok) throw Object.assign(new Error('Fiscal Data'), { status: res.status });
  /** @type {any} */
  const body = await res.json();
  return Array.isArray(body?.data) ? body.data : [];
}

/** Draws lines [{ points: [ms, value][], cls?, color?, width? }] and an optional area under the first. */
function draw(svg, lines, area) {
  const all = lines.flatMap((l) => l.points);
  if (all.length < 2) {
    svg.replaceChildren();
    return null;
  }
  const x0 = Math.min(...all.map((p) => p[0]));
  const x1 = Math.max(...all.map((p) => p[0]));
  let lo = Math.min(...all.map((p) => p[1]));
  let hi = Math.max(...all.map((p) => p[1]));
  const pad = (hi - lo) * 0.06 || Math.abs(hi) * 0.05 || 1;
  lo -= pad;
  hi += pad;
  const x = (t) => ((t - x0) / (x1 - x0 || 1)) * 400;
  const y = (v) => 160 - ((v - lo) / (hi - lo)) * 160;
  const nodes = [];
  lines.forEach((l, i) => {
    const d = l.points
      .map((p, j) => `${j ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`)
      .join('');
    if (i === 0 && area)
      nodes.push(
        svgEl('path', {
          class: 'area',
          d: `${d}L${x(l.points.at(-1)[0]).toFixed(1)},160L${x(l.points[0][0]).toFixed(1)},160Z`,
        }),
      );
    const path = svgEl('path', { class: `line ${l.cls ?? ''}`, d });
    if (l.color) path.setAttribute('stroke', l.color);
    if (l.width) path.setAttribute('stroke-width', String(l.width));
    nodes.push(path);
  });
  svg.replaceChildren(...nodes);
  return { lo: lo + pad, hi: hi - pad, x0, x1 };
}

function drawDebt() {
  const years = RANGES[range] ?? 10;
  const from = Date.now() - years * 365.25 * DAY_MS;
  /** @type {number[][]} */
  let points;
  if (years <= 1 || !history) points = recent.filter((p) => p[0] >= from);
  else {
    points = history.rows.map(([d, t, p]) => [ms(d), t * 1e9, p * 1e9]).filter((p) => p[0] >= from);
    const last = recent.at(-1);
    if (last && (!points.length || last[0] > points.at(-1)[0])) points.push(last);
  }
  for (const b of buttons('data-range'))
    b.setAttribute('aria-pressed', String(b.dataset.range === range));
  const box = draw(
    $('debtChart'),
    [
      { points: points.map((p) => [p[0], p[1]]), cls: 'total' },
      {
        points: points.map((p) => [p[0], p[2]]).filter((p) => Number.isFinite(p[1])),
        cls: 'public',
      },
    ],
    true,
  );
  if (!box) {
    for (const id of ['hi', 'lo', 'from', 'to', 'perf']) $(id).textContent = '';
    if (years > 1 && !history) $('perf').textContent = 'Longer history is loading…';
    return;
  }
  const first = points[0];
  const last = points.at(-1);
  $('hi').textContent = money(box.hi);
  $('lo').textContent = money(box.lo);
  $('from').textContent = DAY.format(new Date(first[0]));
  $('to').textContent = DAY.format(new Date(last[0]));
  const pct = first[1] > 0 ? ((last[1] - first[1]) / first[1]) * 100 : NaN;
  const perf = $('perf');
  perf.className = `perf ${last[1] > first[1] ? 'up' : 'down'}`;
  perf.textContent = `${signed(last[1] - first[1])}${Number.isFinite(pct) ? ` (${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%)` : ''} in ${range}`;
}

function drawTypes() {
  const list = mspd?.rows ?? [];
  const dates = [...new Set(list.map((r) => r.record_date))].sort().reverse();
  const [now, before] = dates;
  if (!now) {
    $('typesHead').textContent = 'The monthly statement is loading…';
    $('typeList').replaceChildren();
    return;
  }
  const at = (d) => list.filter((r) => r.record_date === d);
  const prev = new Map(
    at(before).map((r) => [
      `${r.security_type_desc}|${r.security_class_desc}`,
      num(r.total_mil_amt),
    ]),
  );
  const current = at(now);
  const total = num(
    current.find((r) => r.security_type_desc === 'Total Public Debt Outstanding')?.total_mil_amt,
  );
  $('typesHead').textContent =
    `Monthly Statement of the Public Debt, ${MONTH.format(new Date(ms(now)))} · amounts outstanding, change since the month before`;
  const nodes = [];
  let group = '';
  for (const r of current) {
    if (r.security_type_desc.startsWith('Total') || r.security_class_desc === '_') continue;
    if (r.security_type_desc !== group) {
      group = r.security_type_desc;
      nodes.push(el('li', 'group', group === 'Nonmarketable' ? 'Nonmarketable' : group));
    }
    const value = num(r.total_mil_amt) * 1e6;
    const was = prev.get(`${r.security_type_desc}|${r.security_class_desc}`);
    const diff = Number.isFinite(was) ? value - was * 1e6 : NaN;
    const li = el('li');
    const chg = el(
      'span',
      `chg ${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}`,
      Number.isFinite(diff) && Math.abs(diff) >= 1e6 ? signed(diff) : '–',
    );
    const share = el('div', 'share');
    const fill = el('span');
    fill.style.width = `${total > 0 ? Math.max((num(r.total_mil_amt) / total) * 100, 0.5).toFixed(1) : 0}%`;
    share.append(fill);
    share.title =
      total > 0 ? `${((num(r.total_mil_amt) / total) * 100).toFixed(1)}% of all debt` : '';
    li.append(
      el('span', 'name', r.security_class_desc),
      el('span', 'amt', money(value)),
      chg,
      share,
    );
    nodes.push(li);
  }
  $('typeList').replaceChildren(...nodes);
}

function drawRates() {
  const series = rates?.series ?? {};
  const lines = RATE_SERIES.filter((s) => (series[s.name] ?? []).length > 1)
    .map((s) => ({ ...s, points: series[s.name].map(([d, v]) => [ms(d), v]) }))
    .reverse();
  const box = draw($('rateChart'), lines, false);
  $('rhi').textContent = box ? `${box.hi.toFixed(2)}%` : '';
  $('rlo').textContent = box ? `${box.lo.toFixed(2)}%` : '';
  $('rfrom').textContent = box ? MONTH.format(new Date(box.x0)) : '';
  $('rto').textContent = box ? MONTH.format(new Date(box.x1)) : '';
  $('rateList').replaceChildren(
    ...RATE_SERIES.filter((s) => (series[s.name] ?? []).length > 0).map((s) => {
      const pts = series[s.name];
      const last = pts.at(-1)[1];
      const yearAgo = pts.length > 12 ? pts.at(-13)[1] : NaN;
      const li = el('li');
      const key = el('i');
      key.style.background = s.color;
      const move = Number.isFinite(yearAgo) ? last - yearAgo : NaN;
      li.title = Number.isFinite(move)
        ? `${move >= 0 ? '+' : '−'}${Math.abs(move).toFixed(2)} pt in a year`
        : '';
      li.append(key, el('span', 'name', s.label), el('b', '', `${last.toFixed(3)}%`));
      return li;
    }),
  );
}

function show() {
  for (const b of buttons('data-view'))
    b.setAttribute('aria-selected', String(b.dataset.view === view));
  $('debt').hidden = view !== 'Debt';
  $('types').hidden = view !== 'By type';
  $('rates').hidden = view !== 'Rates';
  if (view === 'Debt') drawDebt();
  if (view === 'By type') drawTypes();
  if (view === 'Rates') drawRates();
}

async function loadRecent() {
  const data = await rows(
    `/v2/accounting/od/debt_to_penny?fields=record_date,tot_pub_debt_out_amt,debt_held_public_amt&filter=record_date:gte:${iso(380)}&sort=-record_date&page%5Bsize%5D=300`,
  );
  recent = data
    .map((r) => [ms(r.record_date), num(r.tot_pub_debt_out_amt), num(r.debt_held_public_amt)])
    .filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .sort((a, b) => a[0] - b[0]);
  const last = recent.at(-1);
  if (!last) throw new Error('no rows');
  $('date').textContent = DAY.format(new Date(last[0]));
  $('total').textContent = money(last[1]);
  $('exact').textContent =
    `$${last[1].toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function loadDaily() {
  const day = today();
  if (history?.at !== day) {
    const data = await rows(
      `/v2/accounting/od/debt_to_penny?fields=record_date,tot_pub_debt_out_amt,debt_held_public_amt&filter=record_date:gte:${iso(20 * 366)}&sort=record_date&page%5Bsize%5D=10000`,
    );
    /** @type {[string, number, number][]} */
    const weekly = [];
    let lastWeek = -1;
    for (const r of data) {
      const t = ms(r.record_date);
      const total = num(r.tot_pub_debt_out_amt);
      if (!Number.isFinite(total)) continue;
      const week = Math.floor(t / (7 * DAY_MS));
      const point = /** @type {[string, number, number]} */ ([
        r.record_date,
        Math.round(total / 1e8) / 10,
        Math.round(num(r.debt_held_public_amt) / 1e8) / 10,
      ]);
      if (week === lastWeek) weekly[weekly.length - 1] = point;
      else weekly.push(point);
      lastWeek = week;
    }
    history = { at: day, rows: weekly };
    await dash.storage.set('history', history);
  }
  if (mspd?.at !== day) {
    const data = await rows(
      '/v1/debt/mspd/mspd_table_1?fields=record_date,security_type_desc,security_class_desc,total_mil_amt&sort=-record_date&page%5Bsize%5D=28',
    );
    mspd = { at: day, rows: data };
    await dash.storage.set('mspd', mspd);
  }
  if (rates?.at !== day) {
    const data = await rows(
      `/v2/accounting/od/avg_interest_rates?fields=record_date,security_desc,avg_interest_rate_amt&filter=record_date:gte:${iso(5 * 366)}&sort=record_date&page%5Bsize%5D=2000`,
    );
    /** @type {Record<string, [string, number][]>} */
    const series = {};
    const wanted = new Set(RATE_SERIES.map((s) => s.name));
    for (const r of data) {
      const v = num(r.avg_interest_rate_amt);
      if (!wanted.has(r.security_desc) || !Number.isFinite(v)) continue;
      (series[r.security_desc] ??= []).push([r.record_date, v]);
    }
    rates = { at: day, series };
    await dash.storage.set('rates', rates);
  }
}

async function load() {
  const results = await Promise.allSettled([loadRecent(), loadDaily()]);
  show();
  const failed = results.find((r) => r.status === 'rejected');
  const now = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (failed && failed.status === 'rejected') say(errorText(failed.reason), true);
  else say(`Updated ${now} · source: U.S. Treasury Fiscal Data`);
}

for (const b of buttons('data-view'))
  b.addEventListener('click', () => {
    view = b.dataset.view;
    show();
  });
for (const b of buttons('data-range'))
  b.addEventListener('click', () => {
    range = b.dataset.range;
    drawDebt();
  });

function setProps(props) {
  view = ['Debt', 'By type', 'Rates'].includes(String(props.view)) ? String(props.view) : 'Debt';
  range = String(props.range) in RANGES ? String(props.range) : '10Y';
}

setProps(dash.props);
void Promise.all([
  dash.storage.get('history').catch(() => undefined),
  dash.storage.get('mspd').catch(() => undefined),
  dash.storage.get('rates').catch(() => undefined),
]).then(([h, m, r]) => {
  history = /** @type {any} */ (h) ?? null;
  mspd = /** @type {any} */ (m) ?? null;
  rates = /** @type {any} */ (r) ?? null;
  dash.refresh(3600, load);
});
dash.onProps((props) => {
  setProps(props);
  show();
});
