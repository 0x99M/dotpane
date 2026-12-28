// Shows Core Web Vitals for phones and desktops side by side and charts up to 40 weeks of history per
// metric, from the Chrome UX Report API and History API with the user's key. Three calls every 6 h.
const BASE = 'https://chromeuxreport.googleapis.com/v1/records:';
const METRICS = {
  LCP: { key: 'largest_contentful_paint', good: 2500, poor: 4000, unit: 'ms' },
  INP: { key: 'interaction_to_next_paint', good: 200, poor: 500, unit: 'ms' },
  CLS: { key: 'cumulative_layout_shift', good: 0.1, poor: 0.25, unit: '' },
  FCP: { key: 'first_contentful_paint', good: 1800, poor: 3000, unit: 'ms' },
  TTFB: { key: 'experimental_time_to_first_byte', good: 800, poor: 1800, unit: 'ms' },
};
const CORE = ['LCP', 'INP', 'CLS'];
const HISTORY = { Phones: 'PHONE', Desktops: 'DESKTOP' };
const SVG = 'http://www.w3.org/2000/svg';
const day = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const note = document.getElementById('note');
const chart = document.getElementById('chart');

/** @type {any} */
let history = null;
let metric = 'LCP';

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add your Google API key in the pane settings';
    case 'PROXY_TIMEOUT':
      return 'The Chrome UX Report took too long to answer';
    default:
      return err?.code
        ? `Could not reach the Chrome UX Report (${err.code})`
        : 'Could not read the Chrome UX Report’s answer';
  }
}

function show(m, v) {
  if (!Number.isFinite(v)) return '–';
  if (!m.unit) return v.toFixed(2);
  return v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`;
}

function rate(m, v) {
  if (!Number.isFinite(v)) return '';
  return v <= m.good ? 'good' : v <= m.poor ? 'ni' : 'poor';
}

const toDate = (d) => (d ? Date.UTC(d.year, d.month - 1, d.day) : NaN);

/** @returns {Promise<{ status: number, body: any }>} */
async function ask(kind, request) {
  const res = await dash.fetch(`${BASE}${kind}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': '{{secrets.CRUX_API_KEY}}' },
    body: JSON.stringify(request),
  });
  if (res.status === 404) return { status: 404, body: null };
  if (!res.ok) throw Object.assign(new Error('http'), { status: res.status });
  return { status: 200, body: await res.json() };
}

function drawDevice(id, label, answer) {
  const section = document.getElementById(id);
  const h = document.createElement('h2');
  h.append(label);
  if (!answer?.body) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = 'Too little Chrome data';
    section.replaceChildren(h, p);
    return;
  }
  const metrics = answer.body.record?.metrics ?? {};
  const dl = document.createElement('dl');
  dl.className = 'vitals';
  const rates = [];
  for (const name of CORE) {
    const m = METRICS[name];
    const v = Number(metrics[m.key]?.percentiles?.p75);
    const r = rate(m, v);
    rates.push(r);
    const div = document.createElement('div');
    div.className = r;
    const dt = document.createElement('dt');
    dt.textContent = name;
    const dd = document.createElement('dd');
    dd.textContent = show(m, v);
    div.title = r
      ? `${name} ${r === 'good' ? 'good' : r === 'ni' ? 'needs improvement' : 'poor'}`
      : '';
    div.append(dt, dd);
    dl.append(div);
  }
  if (rates[0] && rates[2]) {
    const pass = rates.every((r) => r === 'good' || r === '');
    const v = document.createElement('span');
    v.className = `verdict ${pass ? 'pass' : 'fail'}`;
    v.textContent = pass ? 'Passes' : 'Does not pass';
    h.append(v);
  }
  section.replaceChildren(h, dl);
}

function drawTrend() {
  for (const b of document.querySelectorAll('[data-metric]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-metric') === metric));
  chart.replaceChildren();
  const m = METRICS[metric];
  const text = document.getElementById('trend-text');
  const record = history?.record;
  const series = record?.metrics?.[m.key];
  const periods = record?.collectionPeriods ?? [];
  const p75s = (series?.percentilesTimeseries?.p75s ?? []).map((v) =>
    v === null || v === undefined ? NaN : Number(v),
  );
  document.getElementById('from').textContent = periods.length
    ? day.format(toDate(periods[0].lastDate))
    : '';
  document.getElementById('to').textContent = periods.length
    ? day.format(toDate(periods.at(-1).lastDate))
    : '';
  if (p75s.filter(Number.isFinite).length < 2) {
    text.textContent = history ? `Not enough history for ${metric}` : '';
    return;
  }
  const top = Math.max(...p75s.filter(Number.isFinite), m.poor) * 1.15;
  const y = (v) => 100 - (v / top) * 100;
  const band = (cls, from, to) => {
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('class', cls);
    r.setAttribute('x', '0');
    r.setAttribute('width', '300');
    r.setAttribute('y', y(to).toFixed(2));
    r.setAttribute('height', (y(from) - y(to)).toFixed(2));
    chart.append(r);
  };
  band('band-good', 0, m.good);
  band('band-poor', m.poor, top);
  const step = 300 / (p75s.length - 1);
  let d = '';
  let pen = false;
  for (const [i, v] of p75s.entries()) {
    if (!Number.isFinite(v)) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${(i * step).toFixed(1)} ${y(v).toFixed(1)} `;
    pen = true;
  }
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('class', 'line');
  path.setAttribute('d', d.trim());
  chart.append(path);
  const finite = p75s.filter(Number.isFinite);
  const good = (series?.histogramTimeseries?.[0]?.densities ?? [])
    .map((v) => Number(v))
    .filter(Number.isFinite);
  const parts = [`p75 ${show(m, finite[0])} → ${show(m, finite.at(-1))}`];
  if (good.length >= 2)
    parts.push(`good visits ${Math.round(good[0] * 100)}% → ${Math.round(good.at(-1) * 100)}%`);
  text.textContent = parts.join(' · ');
  chart.setAttribute(
    'aria-label',
    `${metric} 75th percentile per week, from ${show(m, finite[0])} to ${show(m, finite.at(-1))}; good is up to ${show(m, m.good)}, poor above ${show(m, m.poor)}`,
  );
}

for (const b of document.querySelectorAll('[data-metric]'))
  b.addEventListener('click', () => {
    metric = b.getAttribute('data-metric') ?? 'LCP';
    drawTrend();
  });

async function load() {
  const raw = String(dash.props.target ?? '').trim();
  let target;
  try {
    target = new URL(/^https?:\/\//iu.test(raw) ? raw : `https://${raw}`);
  } catch {
    target = null;
  }
  if (!raw || !target) {
    note.textContent = 'Set a site address in the pane settings';
    return;
  }
  const page = dash.props.scope === 'This page only';
  document.getElementById('site').textContent = page
    ? `${target.host}${target.pathname}`
    : target.host;
  const which = { [page ? 'url' : 'origin']: page ? target.href : target.origin };
  const keys = Object.values(METRICS).map((m) => m.key);
  const historyFor = String(dash.props.history ?? 'Phones');
  document.getElementById('history-for').textContent = `History for ${historyFor.toLowerCase()}`;
  /** @type {Record<string, unknown>} */
  const histRequest = { ...which, metrics: keys, collectionPeriodCount: 40 };
  if (HISTORY[historyFor]) histRequest.formFactor = HISTORY[historyFor];
  try {
    const [phone, desktop, hist] = await Promise.all([
      ask('queryRecord', { ...which, formFactor: 'PHONE', metrics: keys }),
      ask('queryRecord', { ...which, formFactor: 'DESKTOP', metrics: keys }),
      ask('queryHistoryRecord', histRequest),
    ]);
    drawDevice('phone', 'Phones', phone);
    drawDevice('desktop', 'Desktops', desktop);
    history = hist.body;
    const last = (phone.body ?? desktop.body)?.record?.collectionPeriod?.lastDate;
    document.getElementById('period').textContent = last
      ? `28 days to ${day.format(toDate(last))}`
      : '';
    note.textContent =
      !phone.body && !desktop.body && !hist.body
        ? `Chrome has too little data for this ${page ? 'page' : 'site'} yet`
        : '';
    drawTrend();
  } catch (err) {
    if (err.status === 400 || err.status === 403)
      note.textContent = `Google answered ${err.status} — check the API key and that the Chrome UX Report API is on`;
    else if (err.status === 429) note.textContent = 'Google’s per-minute limit was reached';
    else if (err.status) note.textContent = `Google answered ${err.status}`;
    else note.textContent = failure(err);
  }
}

dash.refresh(21_600, load);
dash.onProps(load);
