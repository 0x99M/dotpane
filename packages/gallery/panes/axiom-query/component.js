// Every 5 minutes runs one APL query on your Axiom edge region (by default a count of a dataset's
// events by bin_auto(_time)) and draws the buckets as bars with the total, peak and latest value.
const HOSTS = {
  'US East 1 (AWS)': 'us-east-1.aws.edge.axiom.co',
  'EU Central 1 (AWS)': 'eu-central-1.aws.edge.axiom.co',
};
const RANGES = {
  'Last hour': ['now-1h', '1 h'],
  'Last 6 hours': ['now-6h', '6 h'],
  'Last 24 hours': ['now-24h', '24 h'],
  'Last 7 days': ['now-7d', '7 d'],
};
const SVG = 'http://www.w3.org/2000/svg';
const NUMERIC = /int|float|long|double|real|decimal|number/u;

const msg = document.getElementById('msg');
const chart = document.getElementById('chart');

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function fmt(n) {
  if (!Number.isFinite(n)) return '–';
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (abs >= 1e4) return `${(n / 1e3).toFixed(1)}k`;
  if (Number.isInteger(n)) return n.toLocaleString();
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function when(ms, long) {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  return long
    ? d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function query() {
  const own = String(dash.props.apl ?? '').trim();
  if (own) return own;
  const dataset =
    String(dash.props.dataset ?? '')
      .replace(/['\]\\]/gu, '')
      .trim() || 'http-logs';
  const filter = String(dash.props.filter ?? '').trim();
  return `['${dataset}']${filter ? ` | where ${filter}` : ''} | summarize count() by bin_auto(_time)`;
}

// Turns a tabular APL result into { time, value, agg, points: [[ms, n], …] } (summed per bucket
// when the query also groups by something else).
function series(data) {
  const table = Array.isArray(data?.tables) ? data.tables[0] : null;
  const fields = Array.isArray(table?.fields) ? table.fields : [];
  const columns = Array.isArray(table?.columns) ? table.columns : [];
  let t = fields.findIndex((f) => f?.name === '_time');
  if (t < 0) t = fields.findIndex((f) => f?.type === 'datetime');
  const v = fields.findIndex((f, i) => i !== t && NUMERIC.test(String(f?.type ?? '')));
  if (t < 0 || v < 0) return null;
  const times = Array.isArray(columns[t]) ? columns[t] : [];
  const values = Array.isArray(columns[v]) ? columns[v] : [];
  const sums = new Map();
  times.forEach((raw, i) => {
    const ms = Date.parse(String(raw));
    const n = Number(values[i]);
    if (Number.isFinite(ms) && Number.isFinite(n)) sums.set(ms, (sums.get(ms) ?? 0) + n);
  });
  return {
    value: String(fields[v]?.name ?? 'value'),
    agg: String(fields[v]?.agg?.name ?? ''),
    points: [...sums.entries()].sort((a, b) => a[0] - b[0]),
  };
}

function bars(points, label) {
  const svg = document.createElementNS(SVG, 'svg');
  const w = 300;
  const h = 100;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  const max = Math.max(1, ...points.map((p) => p[1]));
  const step = w / points.length;
  const base = document.createElementNS(SVG, 'line');
  for (const [k, val] of Object.entries({ x1: 0, x2: w, y1: h - 0.5, y2: h - 0.5 }))
    base.setAttribute(k, String(val));
  svg.append(base);
  points.forEach(([ms, n], i) => {
    const rect = document.createElementNS(SVG, 'rect');
    const bh = Math.max(n > 0 ? 1.5 : 0, (Math.max(0, n) / max) * (h - 4));
    rect.setAttribute('x', String(i * step + step * 0.12));
    rect.setAttribute('width', String(Math.max(0.6, step * 0.76)));
    rect.setAttribute('y', String(h - bh));
    rect.setAttribute('height', String(bh));
    if (i === points.length - 1) rect.setAttribute('class', 'last');
    const tip = document.createElementNS(SVG, 'title');
    tip.textContent = `${when(ms, true)}: ${fmt(n)}`;
    rect.append(tip);
    svg.append(rect);
  });
  return svg;
}

function render(data, rangeLabel) {
  const s = series(data);
  if (!s) {
    chart.replaceChildren();
    show('The query has no time column with a number. End it with summarize … by bin_auto(_time).');
    return;
  }
  const points = s.points;
  const additive = !s.agg || /count|sum/u.test(s.agg);
  const total = points.reduce((sum, p) => sum + p[1], 0);
  const last = points.at(-1);
  const peak = points.reduce((best, p) => (!best || p[1] > best[1] ? p : best), null);
  document.getElementById('big').textContent = additive ? fmt(total) : fmt(last?.[1] ?? NaN);
  document.getElementById('label').textContent = additive
    ? `${s.agg === 'count' || s.value === 'count_' ? 'events' : s.value} in the last ${rangeLabel}`
    : `${s.value}, latest bucket`;
  document.getElementById('peak').textContent = peak
    ? `peak ${fmt(peak[1])} at ${when(peak[0], points.length > 1 && points.at(-1)[0] - points[0][0] > 864e5)}${additive && last ? ` · latest ${fmt(last[1])}` : ''}`
    : '';
  document.getElementById('from').textContent = points.length ? when(points[0][0], true) : '';
  document.getElementById('to').textContent = last ? when(last[0], true) : '';
  if (points.length === 0) {
    chart.replaceChildren();
    show(`No events in the last ${rangeLabel}.`);
    return;
  }
  chart.replaceChildren(bars(points, `${s.value} per time bucket, last ${rangeLabel}`));
}

async function load() {
  msg.hidden = true;
  const host = HOSTS[String(dash.props.region)] ?? HOSTS['US East 1 (AWS)'];
  const [start, rangeLabel] = RANGES[String(dash.props.range)] ?? RANGES['Last 24 hours'];
  const own = String(dash.props.apl ?? '').trim();
  document.getElementById('title').textContent = own
    ? 'Axiom query'
    : `Axiom · ${String(dash.props.dataset ?? '').trim() || 'http-logs'}`;
  document.getElementById('range').textContent = rangeLabel;
  try {
    const res = await dash.fetch(`https://${host}/v1/query/_apl?format=tabular`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer {{secrets.AXIOM_TOKEN}}',
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ apl: query(), startTime: start, endTime: 'now' }),
    });
    if (res.status === 401 || res.status === 403)
      return show(
        `Axiom answered ${res.status}. Check the token, its query access and the region.`,
      );
    if (res.status === 429) return show('Axiom says the query budget is used up for now.');
    if (!res.ok) {
      const body = /** @type {any} */ (await res.json().catch(() => null));
      const why = typeof body?.message === 'string' ? `: ${body.message.slice(0, 160)}` : '.';
      return show(`Axiom answered ${res.status}${why}`);
    }
    render(/** @type {any} */ (await res.json()), rangeLabel);
  } catch (err) {
    dash.log('Axiom call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Axiom API token in settings.');
    show(`Could not reach Axiom (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
