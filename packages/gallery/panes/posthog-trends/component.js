// Reads one saved PostHog trends insight every 10 minutes (PostHog recalculates only when its cache
// is stale) and draws each series as a line with its total, latest value and change on the previous period.
const HOSTS = { 'US (us.posthog.com)': 'us.posthog.com', 'EU (eu.posthog.com)': 'eu.posthog.com' };
const COLORS = ['#1a1c1f', '#8fbf14', '#6d9bff', '#c4320a', '#b88a12'];
const AUTH = { authorization: 'Bearer {{secrets.POSTHOG_KEY}}', accept: 'application/json' };
const SVG = 'http://www.w3.org/2000/svg';

const chart = document.getElementById('chart');
const msg = document.getElementById('msg');
let latest = { key: '', at: 0, id: '' };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attrs) {
  const node = /** @type {SVGElement} */ (document.createElementNS(SVG, tag));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function fmt(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '–';
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (Math.abs(v) >= 1e4) return `${(v / 1e3).toFixed(1)}k`;
  return Number.isInteger(v)
    ? v.toLocaleString()
    : v.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function day(text) {
  const t = Date.parse(String(text ?? '').replace(' ', 'T'));
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

const host = () => HOSTS[String(dash.props.region)] ?? 'us.posthog.com';
function project() {
  const p = String(dash.props.project ?? '').trim() || '@current';
  return /^(@current|\d+)$/u.test(p) ? p : encodeURIComponent(p);
}

async function call(path, cache) {
  const res = await dash.fetch(`https://${host()}/api/projects/${project()}${path}`, {
    headers: AUTH,
    cache,
  });
  if (res.status === 401) throw new Error('PostHog answered 401. Check the personal API key.');
  if (res.status === 403)
    throw new Error('PostHog answered 403. The key needs insight:read on this project.');
  if (res.status === 404) throw new Error('PostHog found no such insight or project.');
  if (res.status === 429) throw new Error('PostHog is rate limiting. It will retry shortly.');
  if (!res.ok) throw new Error(`PostHog answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

async function insightId() {
  const want = String(dash.props.insight ?? '').trim();
  if (want) return want;
  const key = `${host()}|${project()}`;
  if (latest.id && latest.key === key && Date.now() - latest.at < 3600000) return latest.id;
  const data = await call(
    '/insights/?saved=true&insight=TRENDS&order=-last_modified_at&limit=1&basic=true',
    3600,
  );
  const first = Array.isArray(data?.results) ? data.results[0] : null;
  latest = { key, at: Date.now(), id: first?.short_id ? String(first.short_id) : '' };
  return latest.id;
}

function render(insight) {
  document.getElementById('title').textContent = String(
    insight.name || insight.derived_name || 'PostHog trend',
  );
  const range = insight.resolved_date_range ?? {};
  document.getElementById('range').textContent =
    range.date_from && range.date_to ? `${day(range.date_from)} – ${day(range.date_to)}` : '';
  const kind = insight.query?.source?.kind ?? insight.query?.kind;
  const all = (Array.isArray(insight.result) ? insight.result : []).filter(
    (s) => s && typeof s === 'object' && !Array.isArray(s),
  );
  if (kind !== 'TrendsQuery' || all.length === 0) {
    chart.replaceChildren();
    document.getElementById('legend').replaceChildren();
    document.getElementById('big').textContent = '';
    return show(
      kind && kind !== 'TrendsQuery'
        ? 'This insight is not a trend. Pick a trends insight in settings.'
        : 'No results yet for this insight.',
    );
  }
  const series = all.filter((s) => s.compare_label !== 'previous').slice(0, 5);
  const previous = all.filter((s) => s.compare_label === 'previous');
  const total = (s) => Number(s.aggregated_value ?? s.count) || 0;
  const main = series[0];
  document.getElementById('big').textContent = fmt(total(main));
  const prev = previous.find((p) => p.label === main.label) ?? previous[0];
  const change = document.getElementById('change');
  change.textContent = '';
  if (prev && total(prev) > 0) {
    const d = (total(main) - total(prev)) / total(prev);
    change.textContent = `${d >= 0 ? '+' : ''}${(d * 100).toFixed(1)}% vs previous`;
    change.dataset.tone = d >= 0 ? 'up' : 'down';
  }

  const lines = series.map((s) =>
    (Array.isArray(s.data) ? s.data : []).map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0)),
  );
  const len = Math.max(0, ...lines.map((l) => l.length));
  const max = Math.max(1, ...lines.flat());
  const x = (i) => (len > 1 ? (i / (len - 1)) * 300 : 150);
  const y = (v) => 96 - (v / max) * 90;
  const parts = [25, 50, 75].map((p) =>
    svg('line', { class: 'grid', x1: 0, x2: 300, y1: p, y2: p }),
  );
  if (lines[0]?.length > 1) {
    const pts = lines[0].map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
    parts.push(
      svg('polygon', {
        class: 'area',
        points: `0,96 ${pts.join(' ')} ${x(lines[0].length - 1).toFixed(1)},96`,
      }),
    );
  }
  lines.forEach((l, k) => {
    if (l.length < 2) return;
    parts.push(
      svg('polyline', {
        points: l.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' '),
        stroke: COLORS[k % COLORS.length],
      }),
    );
  });
  chart.replaceChildren(...parts);
  chart.setAttribute(
    'aria-label',
    `${series.map((s) => `${String(s.label ?? 'Series')}: ${fmt(total(s))}`).join('; ')}`,
  );
  const days = Array.isArray(main.days) ? main.days : [];
  document.getElementById('from').textContent = day(days[0]);
  document.getElementById('to').textContent = day(days[days.length - 1]);
  document.getElementById('legend').replaceChildren(
    ...series.map((s, k) => {
      const li = el('li');
      const key = el('span', 'key');
      key.style.background = COLORS[k % COLORS.length];
      const data = Array.isArray(s.data) ? s.data : [];
      const last = data.length ? ` · last ${fmt(data[data.length - 1])}` : '';
      li.append(
        key,
        el('span', 'label', String(s.label ?? 'Series')),
        el('b', '', fmt(total(s))),
        last,
      );
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const id = await insightId();
    if (!id) {
      chart.replaceChildren();
      return show('No saved trends insight found. Add an insight short ID in settings.');
    }
    render(await call(`/insights/${encodeURIComponent(id)}/?refresh=blocking`));
  } catch (err) {
    dash.log('PostHog call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your PostHog personal API key in settings.');
    show(err.code ? `Could not reach PostHog (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(load);
