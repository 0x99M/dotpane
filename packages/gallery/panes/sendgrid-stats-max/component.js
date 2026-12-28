// Every 30 minutes, three SendGrid calls: daily global stats for 30 days, the top 10 categories by
// deliveries over the same days, and the 25 latest bounced addresses. Rates are for the 30 days.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.sendgrid.com/v3/';
const HEADERS = { authorization: 'Bearer {{secrets.SENDGRID_KEY}}', accept: 'application/json' };
const SVG = 'http://www.w3.org/2000/svg';
const VIEWS = ['Trend', 'Categories', 'Bounces'];
const METRICS = {
  Delivered: 'delivered',
  Opens: 'unique_opens',
  Clicks: 'unique_clicks',
  Bounces: 'bounces',
};
const number = (n) => new Intl.NumberFormat().format(n);
const day = (t) => new Date(t).toISOString().slice(0, 10);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const pct = (part, whole) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '–');

class Answer extends Error {}

let view = VIEWS.includes(String(dash.props.view)) ? String(dash.props.view) : 'Trend';
let metric = String(dash.props.metric) in METRICS ? String(dash.props.metric) : 'Delivered';
let data = null;

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache: 300 });
  if (!res.ok)
    throw new Answer(
      `SendGrid answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key and its Stats and Suppressions access' : res.status === 429 ? ' — too many calls, it will try again' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

async function load() {
  try {
    const start = day(Date.now() - 29 * 86_400_000);
    const [stats, categories, bounces] = await Promise.all([
      get(`stats?start_date=${start}&aggregated_by=day`),
      get(
        `categories/stats/sums?start_date=${start}&sort_by_metric=delivered&sort_by_direction=desc&limit=10`,
      ),
      get('suppression/bounces?limit=25'),
    ]);
    const byDate = new Map(
      (Array.isArray(stats) ? stats : []).map((r) => [
        String(r?.date ?? '').slice(0, 10),
        (Array.isArray(r?.stats) ? r.stats[0]?.metrics : null) ?? {},
      ]),
    );
    const days = [];
    for (let i = 29; i >= 0; i--) {
      const d = day(Date.now() - i * 86_400_000);
      days.push({ date: d, m: byDate.get(d) ?? {} });
    }
    data = {
      days,
      categories: Array.isArray(categories?.stats) ? categories.stats : [],
      bounces: (Array.isArray(bounces) ? bounces : [])
        .slice()
        .sort((a, b) => num(b?.created) - num(a?.created)),
    };
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach SendGrid (${String(err?.code ?? 'error')}).`;
  }
}

const total = (key) => data.days.reduce((s, d) => s + num(d.m[key]), 0);

function render() {
  for (const name of VIEWS) $(`tab-${name}`).setAttribute('aria-selected', String(view === name));
  drawMetricButtons();
  if (!data) return;
  const delivered = total('delivered');
  $('delivered').textContent = number(delivered);
  $('open').textContent = pct(total('unique_opens'), delivered);
  $('click').textContent = pct(total('unique_clicks'), delivered);
  $('bounce').textContent = pct(total('bounces'), total('processed'));
  $('spam').textContent = number(total('spam_reports'));
  $('when').textContent = `${number(total('requests'))} requests`;
  $('trend').hidden = view !== 'Trend';
  $('list').hidden = view === 'Trend';
  if (view === 'Trend') drawChart();
  else $('list').replaceChildren(...(view === 'Categories' ? categoryRows() : bounceRows()));
}

function drawMetricButtons() {
  $('metrics').replaceChildren(
    ...Object.keys(METRICS).map((name) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = name;
      b.setAttribute('aria-pressed', String(name === metric));
      b.addEventListener('click', () => {
        metric = name;
        render();
      });
      return b;
    }),
  );
}

const short = (date) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function drawChart() {
  const key = METRICS[metric];
  const series = data.days.map((d) => ({ date: d.date, n: num(d.m[key]) }));
  const top = Math.max(...series.map((x) => x.n), 1);
  const w = 600 / series.length;
  $('bar-g').replaceChildren(
    ...series.map((x, i) => {
      const h = Math.max((x.n / top) * 96, x.n > 0 ? 2 : 0.5);
      const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      rect.setAttribute('x', (i * w + w * 0.12).toFixed(1));
      rect.setAttribute('width', (w * 0.76).toFixed(1));
      rect.setAttribute('y', (100 - h).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      if (i === series.length - 1) rect.setAttribute('class', 'hi');
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `${short(x.date)}: ${number(x.n)} ${metric.toLowerCase()}`;
      rect.append(tip);
      return rect;
    }),
  );
  const best = series.reduce((a, b) => (b.n > a.n ? b : a));
  $('from').textContent = short(series[0].date);
  $('peak').textContent = `Peak ${number(best.n)} on ${short(best.date)}`;
  $('bars').setAttribute(
    'aria-label',
    `${metric} per day for 30 days, peak ${number(best.n)} on ${short(best.date)}`,
  );
}

function row(title, value, meta, share) {
  const li = document.createElement('li');
  const a = document.createElement('span');
  a.className = 'main';
  a.textContent = title;
  const b = document.createElement('span');
  b.className = 'amount';
  b.textContent = value;
  const c = document.createElement('span');
  c.className = 'meta';
  c.textContent = meta;
  li.append(a, b, c);
  if (share !== null) {
    const bar = document.createElement('span');
    bar.className = 'fill';
    bar.style.width = `${String(Math.max(0, Math.min(Number.isFinite(share) ? share : 0, 100)))}%`;
    li.append(bar);
  }
  return li;
}

function empty(text) {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = text;
  return [li];
}

function categoryRows() {
  if (data.categories.length === 0) return empty('No categories in the last 30 days.');
  const top = Math.max(...data.categories.map((c) => num(c?.metrics?.delivered)), 1);
  return data.categories.map((c) => {
    const m = c?.metrics ?? {};
    const delivered = num(m.delivered);
    return row(
      String(c?.name || 'Category'),
      `${number(delivered)} delivered`,
      `${pct(num(m.unique_opens), delivered)} open · ${pct(num(m.unique_clicks), delivered)} click · ${number(num(m.bounces))} bounces`,
      (delivered / top) * 100,
    );
  });
}

function bounceRows() {
  if (data.bounces.length === 0) return empty('No bounced addresses. Nice.');
  return data.bounces.map((b) => {
    const t = num(b?.created) * 1000;
    return row(
      String(b?.email || 'Unknown address'),
      t > 0 ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '',
      [String(b?.status ?? ''), String(b?.reason ?? '')].filter(Boolean).join(' · ') || 'Bounced',
      null,
    );
  });
}

for (const name of VIEWS)
  $(`tab-${name}`).addEventListener('click', () => {
    view = name;
    render();
  });

dash.onProps(() => {
  if (VIEWS.includes(String(dash.props.view))) view = String(dash.props.view);
  if (String(dash.props.metric) in METRICS) metric = String(dash.props.metric);
  render();
});
render();
dash.refresh(1800, load);
