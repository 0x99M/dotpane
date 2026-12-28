// Reads up to six saved PostHog insights every 20 minutes, trends and funnels, optionally with one
// date range for all, and shows them as tiles plus a large view of the picked one.
const HOSTS = { 'US (us.posthog.com)': 'us.posthog.com', 'EU (eu.posthog.com)': 'eu.posthog.com' };
const RANGES = {
  'Last 7 days': '-7d',
  'Last 14 days': '-14d',
  'Last 30 days': '-30d',
  'Last 90 days': '-90d',
};
const COLORS = ['#1a1c1f', '#8fbf14', '#6d9bff', '#c4320a', '#b88a12'];
const AUTH = { authorization: 'Bearer {{secrets.POSTHOG_KEY}}', accept: 'application/json' };
const SVG = 'http://www.w3.org/2000/svg';

const msg = document.getElementById('msg');
let latest = { key: '', at: 0, ids: [] };
let insights = [];
let picked = '';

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

function why(err) {
  dash.log('PostHog call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND')
    return 'Add your PostHog personal API key in settings.';
  return err.code ? `Could not reach PostHog (${String(err.code)}).` : String(err.message);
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

const pct = (x) => `${(x * 100).toFixed(1)}%`;

function day(text) {
  const t = Date.parse(String(text ?? '').replace(' ', 'T'));
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function duration(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return '';
  if (s < 60) return `${Math.round(s)} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${(s / 3600).toFixed(1)} h`;
  return `${(s / 86400).toFixed(1)} d`;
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

async function insightIds() {
  const want = (Array.isArray(dash.props.insights) ? dash.props.insights : [])
    .map((s) => String(s).trim())
    .filter(Boolean);
  if (want.length) return want.slice(0, 6);
  const key = `${host()}|${project()}`;
  if (latest.ids.length && latest.key === key && Date.now() - latest.at < 3600000)
    return latest.ids;
  const list = (type, limit) =>
    call(
      `/insights/?saved=true&insight=${type}&order=-last_modified_at&limit=${limit}&basic=true`,
      3600,
    ).then((d) => (Array.isArray(d?.results) ? d.results : []));
  const [trends, funnels] = await Promise.all([list('TRENDS', 4), list('FUNNELS', 2)]);
  const ids = [...trends, ...funnels].map((i) => String(i?.short_id ?? '')).filter(Boolean);
  latest = { key, at: Date.now(), ids };
  return ids;
}

const kindOf = (i) => i?.query?.source?.kind ?? i?.query?.kind ?? '';
const total = (s) => Number(s?.aggregated_value ?? s?.count) || 0;
const nums = (s) => (Array.isArray(s?.data) ? s.data : []).map((v) => Number(v) || 0);

function trendSeries(i) {
  const all = (Array.isArray(i.result) ? i.result : []).filter(
    (s) => s && typeof s === 'object' && !Array.isArray(s),
  );
  return {
    current: all.filter((s) => s.compare_label !== 'previous').slice(0, 5),
    previous: all.filter((s) => s.compare_label === 'previous'),
  };
}

function funnelSteps(i) {
  const r = Array.isArray(i.result) ? i.result : [];
  const steps = Array.isArray(r[0]) ? r[0] : r;
  return steps.filter((s) => s && typeof s === 'object' && 'count' in s);
}

function headline(i) {
  const kind = kindOf(i);
  if (kind === 'TrendsQuery') {
    const s = trendSeries(i).current[0];
    return s ? fmt(total(s)) : '–';
  }
  if (kind === 'FunnelsQuery') {
    const steps = funnelSteps(i);
    const first = Number(steps[0]?.count) || 0;
    return first > 0 ? pct((Number(steps[steps.length - 1]?.count) || 0) / first) : '–';
  }
  return '–';
}

function lineChart(lines, w, h, area) {
  const len = Math.max(0, ...lines.map((l) => l.length));
  const max = Math.max(1, ...lines.flat());
  const x = (k) => (len > 1 ? (k / (len - 1)) * w : w / 2);
  const y = (v) => h - 2 - (v / max) * (h - 6);
  const parts = [];
  if (area && lines[0]?.length > 1) {
    const pts = lines[0].map((v, k) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`);
    parts.push(
      svg('polygon', {
        class: 'area',
        points: `0,${h - 2} ${pts.join(' ')} ${x(lines[0].length - 1).toFixed(1)},${h - 2}`,
      }),
    );
  }
  lines.forEach((l, k) => {
    if (l.length < 2) return;
    parts.push(
      svg('polyline', {
        points: l.map((v, j) => `${x(j).toFixed(1)},${y(v).toFixed(1)}`).join(' '),
        stroke: COLORS[k % COLORS.length],
      }),
    );
  });
  return parts;
}

function focusTrend(i, body) {
  const { current, previous } = trendSeries(i);
  const main = current[0];
  const prev = previous.find((p) => p.label === main?.label) ?? previous[0];
  const change = document.getElementById('f-change');
  if (main && prev && total(prev) > 0) {
    const d = (total(main) - total(prev)) / total(prev);
    change.textContent = `${d >= 0 ? '+' : ''}${(d * 100).toFixed(1)}% vs previous`;
    change.dataset.tone = d >= 0 ? 'up' : 'down';
  }
  const chart = svg('svg', { class: 'chart', viewBox: '0 0 300 100', preserveAspectRatio: 'none' });
  chart.setAttribute('role', 'img');
  chart.setAttribute(
    'aria-label',
    current.map((s) => `${String(s.label ?? 'Series')}: ${fmt(total(s))}`).join('; '),
  );
  chart.append(
    ...[25, 50, 75].map((p) => svg('line', { class: 'grid', x1: 0, x2: 300, y1: p, y2: p })),
    ...lineChart(current.map(nums), 300, 100, true),
  );
  const days = Array.isArray(main?.days) ? main.days : [];
  const axis = el('div', 'axis');
  axis.append(el('span', '', day(days[0])), el('span', '', day(days[days.length - 1])));
  const legend = el('ul', 'legend');
  legend.append(
    ...current.map((s, k) => {
      const li = el('li');
      const key = el('span', 'key');
      key.style.background = COLORS[k % COLORS.length];
      const d = nums(s);
      li.append(
        key,
        el('span', 'label', String(s.label ?? 'Series')),
        el('b', '', fmt(total(s))),
        d.length ? ` · last ${fmt(d[d.length - 1])}` : '',
      );
      return li;
    }),
  );
  body.append(chart, axis, legend);
}

function focusFunnel(i, body) {
  const steps = funnelSteps(i);
  const first = Number(steps[0]?.count) || 0;
  const list = el('ul', 'steps');
  list.setAttribute('aria-label', 'Funnel steps');
  list.append(
    ...steps.map((s, k) => {
      const count = Number(s.count) || 0;
      const before = k > 0 ? Number(steps[k - 1].count) || 0 : count;
      const li = el('li');
      li.append(
        el('span', 'label', `${k + 1}. ${String(s.custom_name || s.name || 'Step')}`),
        el('b', '', `${fmt(count)} · ${first ? pct(count / first) : '–'}`),
      );
      const bar = el('div', 'bar');
      const fill = el('span');
      fill.style.width = `${first ? Math.max(1, (count / first) * 100) : 0}%`;
      bar.append(fill);
      li.append(bar);
      if (k > 0) {
        const median = duration(s.median_conversion_time);
        li.append(
          el(
            'span',
            'note',
            [
              before ? `${pct(count / before)} from step ${k}` : '',
              `${fmt(before - count)} dropped`,
              median ? `median ${median}` : '',
            ]
              .filter(Boolean)
              .join(' · '),
          ),
        );
      }
      return li;
    }),
  );
  if (Array.isArray(i.result?.[0]))
    body.append(el('p', 'msg', 'Showing the first breakdown value only.'));
  body.append(list);
}

function renderFocus() {
  const i = insights.find((x) => x.short_id === picked) ?? insights[0];
  const body = document.getElementById('f-body');
  const change = document.getElementById('f-change');
  change.textContent = '';
  body.replaceChildren();
  if (!i) return;
  const kind = kindOf(i);
  document.getElementById('f-name').textContent = String(i.name || i.derived_name || 'Insight');
  const range = i.resolved_date_range ?? {};
  document.getElementById('f-meta').textContent = [
    kind === 'FunnelsQuery' ? 'Funnel' : kind === 'TrendsQuery' ? 'Trend' : 'Other',
    range.date_from && range.date_to ? `${day(range.date_from)} – ${day(range.date_to)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  document.getElementById('f-big').textContent =
    kind === 'FunnelsQuery' ? `${headline(i)} converted` : headline(i);
  if (kind === 'TrendsQuery') focusTrend(i, body);
  else if (kind === 'FunnelsQuery') focusFunnel(i, body);
  else body.append(el('p', 'msg', 'This pane shows trends and funnels only.'));
}

function renderTiles() {
  document.getElementById('tiles').replaceChildren(
    ...insights.map((i) => {
      const li = el('li');
      const b = el('button', 'tile');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(i.short_id === picked));
      const kind = kindOf(i);
      b.append(
        el('span', 't-name', String(i.name || i.derived_name || 'Insight')),
        el('span', 't-kind', kind === 'FunnelsQuery' ? 'Funnel conversion' : 'Trend total'),
        el('span', 't-value', headline(i)),
      );
      if (kind === 'TrendsQuery') {
        const s = svg('svg', {
          class: 'spark',
          viewBox: '0 0 100 20',
          preserveAspectRatio: 'none',
        });
        s.setAttribute('aria-hidden', 'true');
        s.append(...lineChart([nums(trendSeries(i).current[0])], 100, 20, false));
        b.append(s);
      }
      b.addEventListener('click', () => {
        picked = String(i.short_id);
        renderTiles();
        renderFocus();
      });
      li.append(b);
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const ids = await insightIds();
    if (ids.length === 0) {
      insights = [];
      renderTiles();
      renderFocus();
      return show('No saved trends or funnels found. Add insight short IDs in settings.');
    }
    const from = RANGES[String(dash.props.range)];
    const override = from
      ? `&filters_override=${encodeURIComponent(JSON.stringify({ date_from: from, date_to: null }))}`
      : '';
    // One at a time: PostHog runs at most 3 queries per project at once.
    const next = [];
    const failed = [];
    for (const id of ids) {
      try {
        const i = await call(`/insights/${encodeURIComponent(id)}/?refresh=blocking${override}`);
        if (i?.short_id) next.push(i);
        else failed.push(id);
      } catch (err) {
        if (err.code === 'PROXY_SECRET_NOT_BOUND') throw err;
        failed.push(`${id}: ${why(err)}`);
      }
    }
    insights = next;
    if (!insights.some((i) => i.short_id === picked)) picked = String(insights[0]?.short_id ?? '');
    document.getElementById('summary').textContent = [
      `${insights.length} insight${insights.length === 1 ? '' : 's'}`,
      from ? String(dash.props.range).toLowerCase() : 'saved ranges',
    ].join(' · ');
    renderTiles();
    renderFocus();
    if (failed.length) show(`Could not load ${failed.join('; ')}`);
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(1200, load);
dash.onProps(load);
