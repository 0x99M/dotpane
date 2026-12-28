// A year of Baremetrics summary metrics, read hourly in one call: MRR, ARR, customers and LTV,
// a chart of MRR, customers, churn or ARPU over 30 days to 12 months, and the period's movement.
const $ = (id) => document.getElementById(id);
const note = $('note');
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;
const METRICS = {
  mrr: { label: 'MRR', kind: 'money' },
  active_customers: { label: 'Active customers', kind: 'count' },
  user_churn: { label: 'User churn', kind: 'percent' },
  revenue_churn: { label: 'Revenue churn', kind: 'percent' },
  arpu: { label: 'ARPU', kind: 'money' },
};
const RANGES = [30, 90, 365];
const MOVES = [
  ['new_customers', 'New customers', 'count'],
  ['reactivated_customers', 'Reactivations', 'count'],
  ['upgrades', 'Upgrades', 'count'],
  ['downgrades', 'Downgrades', 'count'],
  ['cancellations', 'Cancellations', 'count'],
  ['trial_conversions', 'Trial conversions', 'count'],
  ['failed_charges', 'Failed charges', 'count'],
  ['net_revenue', 'Net revenue', 'money'],
  ['refunds', 'Refunds', 'money'],
  ['fees', 'Fees', 'money'],
];
let metric = 'mrr';
let range = 90;
let days = null;

class Answer extends Error {}

function money(cents, compact = true) {
  const currency = String(dash.props.currency || 'USD')
    .trim()
    .toUpperCase();
  const value = (Number(cents) || 0) / 100;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      notation: compact && Math.abs(value) >= 100_000 ? 'compact' : 'standard',
      maximumFractionDigits: compact && Math.abs(value) >= 100_000 ? 1 : 0,
    }).format(value);
  } catch {
    return `${new Intl.NumberFormat().format(Math.round(value))} ${currency}`;
  }
}

function show(value, kind) {
  if (kind === 'money') return money(value);
  if (kind === 'percent') return `${((Number(value) || 0) / 100).toFixed(2)}%`;
  return new Intl.NumberFormat().format(Number(value) || 0);
}

const isoDay = (t) => new Date(t).toISOString().slice(0, 10);

function change(a, b) {
  if (!(Number(a) > 0)) return '';
  const pct = ((Number(b) - Number(a)) / Number(a)) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

async function load() {
  try {
    const res = await dash.fetch(
      `https://api.baremetrics.com/v1/metrics?start_date=${isoDay(Date.now() - 365 * DAY)}&end_date=${isoDay(Date.now())}`,
      { headers: { authorization: 'Bearer {{secrets.BAREMETRICS_KEY}}' }, cache: 1800 },
    );
    if (!res.ok)
      throw new Answer(
        `Baremetrics answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key' : ''}.`,
      );
    /** @type {any} */
    const body = await res.json();
    days = (Array.isArray(body?.metrics) ? body.metrics : [])
      .filter((m) => m && /^\d{4}-\d{2}-\d{2}$/u.test(String(m.human_date)))
      .sort((a, b) => String(a.human_date).localeCompare(String(b.human_date)));
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Baremetrics (${String(err?.code ?? 'error')}).`;
  }
}

function span(cls, text) {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
}

function render() {
  for (const key of Object.keys(METRICS))
    $(`m-${key}`).setAttribute('aria-selected', String(key === metric));
  for (const r of RANGES) $(`r-${String(r)}`).setAttribute('aria-pressed', String(r === range));
  if (!days) return;
  const last = days.at(-1);
  if (!last) {
    note.textContent = 'No metrics yet — is a data source connected in Baremetrics?';
    return;
  }
  const since = isoDay(Date.now() - range * DAY);
  const period = days.filter((m) => String(m.human_date) >= since);
  const first = period[0] ?? last;
  $('asof').textContent = `as of ${String(last.human_date)}`;
  $('mrr').textContent = `${money(last.mrr)} ${change(first.mrr, last.mrr)}`.trim();
  $('arr').textContent = money(last.arr);
  $('customers').textContent =
    `${show(last.active_customers, 'count')} ${change(first.active_customers, last.active_customers)}`.trim();
  $('ltv').textContent = money(last.ltv);

  const def = METRICS[metric];
  const values = period.map((m) => Number(m[metric])).map((v) => (Number.isFinite(v) ? v : 0));
  $('chart-title').textContent =
    `${def.label} · ${range === 365 ? '12 months' : `${String(range)} days`}`;
  $('chart').setAttribute('aria-label', `${def.label} over the period`);
  const svg = $('chart');
  if (values.length >= 2) {
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const spread = hi - lo || 1;
    const pts = values.map(
      (v, i) =>
        `${((i / (values.length - 1)) * 300).toFixed(1)},${(95 - ((v - lo) / spread) * 88).toFixed(1)}`,
    );
    const area = /** @type {SVGPolygonElement} */ (document.createElementNS(SVG, 'polygon'));
    area.setAttribute('points', `0,100 ${pts.join(' ')} 300,100`);
    const line = /** @type {SVGPolylineElement} */ (document.createElementNS(SVG, 'polyline'));
    line.setAttribute('points', pts.join(' '));
    const dot = /** @type {SVGCircleElement} */ (document.createElementNS(SVG, 'circle'));
    const [x, y] = pts[pts.length - 1].split(',');
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', y);
    dot.setAttribute('r', '3');
    svg.replaceChildren(area, line, dot);
    $('range').textContent = `low ${show(lo, def.kind)} · high ${show(hi, def.kind)}`;
  } else {
    svg.replaceChildren();
    $('range').textContent = 'Not enough days yet';
  }
  $('from').textContent =
    `${show(values[0] ?? 0, def.kind)} on ${String(first.human_date).slice(5)}`;
  $('to').textContent = `${show(values.at(-1) ?? 0, def.kind)} now`;

  $('move-title').textContent =
    `Movement · ${range === 365 ? '12 months' : `${String(range)} days`}`;
  const sums = MOVES.map(([key, label, kind]) => ({
    label,
    kind,
    total: period.reduce((s, m) => s + (Number(m[key]) || 0), 0),
  }));
  const top = Math.max(1, ...sums.filter((s) => s.kind === 'count').map((s) => s.total));
  $('list').replaceChildren(
    ...sums.map(({ label, kind, total }) => {
      const li = document.createElement('li');
      li.className = 'plain';
      li.append(span('main', label), span('amount', show(total, kind)));
      if (kind === 'count') {
        const fill = span('fill', '');
        fill.style.width = `${String(Math.max(total ? 2 : 0, (total / top) * 100))}%`;
        li.append(fill);
      }
      return li;
    }),
  );
  note.textContent = `Summary metrics from Baremetrics, all sources · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

for (const key of Object.keys(METRICS))
  $(`m-${key}`).addEventListener('click', () => {
    metric = key;
    render();
  });
for (const r of RANGES)
  $(`r-${String(r)}`).addEventListener('click', () => {
    range = r;
    render();
  });

dash.refresh(3600, load);
dash.onProps(() => void load());
