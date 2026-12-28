// Every 5 minutes one Cloudflare GraphQL Analytics call for the last 7 days of a zone: daily
// requests, visitors and threats as a chart, cache hit ratio, bandwidth and top countries.
const API = 'https://api.cloudflare.com/client/v4';
const HEADERS = {
  authorization: 'Bearer {{secrets.CLOUDFLARE_TOKEN}}',
  'content-type': 'application/json',
};
const QUERY = `query ($zone: string!, $from: Date!, $to: Date!) {
  viewer { zones(filter: { zoneTag: $zone }) {
    days: httpRequests1dGroups(limit: 7, orderBy: [date_ASC], filter: { date_geq: $from, date_leq: $to }) {
      dimensions { date }
      sum { requests cachedRequests threats bytes countryMap { clientCountryName requests threats } }
      uniq { uniques }
    }
  } }
}`;

const msg = document.getElementById('msg');
const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-metric]')]);
const count = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });
let regions = null;
try {
  regions = new Intl.DisplayNames(['en'], { type: 'region' });
} catch {
  regions = null;
}
let zone = { prop: null, id: '', name: '' };
let days = [];
let metric = 'requests';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Bars in a 300 × 80 box; each item is { value, tone } with tone '', 'hi' or 'bad'. */
function barChart(svg, items, label) {
  const w = 300;
  const h = 80;
  const max = Math.max(...items.map((i) => i.value), 1);
  const step = w / Math.max(items.length, 1);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-label', label);
  svg.replaceChildren(
    ...items.map((item, i) => {
      const bar = document.createElementNS(SVG_NS, 'rect');
      const height = Math.max((item.value / max) * (h - 4), item.value > 0 ? 2 : 1);
      bar.setAttribute('class', `bar ${item.tone}`.trim());
      bar.setAttribute('x', (i * step + step * 0.15).toFixed(1));
      bar.setAttribute('width', (step * 0.7).toFixed(1));
      bar.setAttribute('y', (h - height).toFixed(1));
      bar.setAttribute('height', height.toFixed(1));
      return bar;
    }),
  );
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function bytes(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let value = n;
  let i = 0;
  while (value >= 1000 && i < units.length - 1) {
    value /= 1000;
    i += 1;
  }
  return `${value.toFixed(value >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function country(code) {
  const c = String(code ?? '');
  if (c === 'T1') return 'Tor network';
  if (c === 'XX' || c === '') return 'Unknown';
  try {
    return regions?.of(c) ?? c;
  } catch {
    return c;
  }
}

async function findZone(prop) {
  if (zone.prop === prop && zone.id) return zone;
  const query = prop ? `?per_page=50&name=${encodeURIComponent(prop)}` : '?per_page=50';
  const res = await dash.fetch(`${API}/zones${query}`, { headers: HEADERS });
  const data = /** @type {any} */ (await res.json());
  if (!res.ok || data.success === false)
    throw new Error(
      `Cloudflare answered ${res.status}: ${String(data.errors?.[0]?.message ?? 'check the token')}`,
    );
  const found = (Array.isArray(data.result) ? data.result : []).find((z) => z && z.id);
  if (!found)
    throw new Error(prop ? `No zone named ${prop} for this token.` : 'This token sees no zones.');
  zone = { prop, id: String(found.id), name: String(found.name ?? prop) };
  return zone;
}

const valueOf = (d) =>
  metric === 'visitors'
    ? Number(d.uniq?.uniques) || 0
    : metric === 'threats'
      ? Number(d.sum?.threats) || 0
      : Number(d.sum?.requests) || 0;

function renderChart() {
  for (const b of tabs) b.setAttribute('aria-selected', String(b.dataset.metric === metric));
  const items = days.map((d, i) => ({
    value: valueOf(d),
    tone: i === days.length - 1 ? 'hi' : '',
  }));
  const label = days.map(
    (d) =>
      `${weekday.format(Date.parse(String(d.dimensions?.date).slice(0, 10)))} ${count.format(valueOf(d))}`,
  );
  barChart(
    document.getElementById('chart'),
    items,
    `${metric} per day: ${label.join(', ') || 'no data'}`,
  );
  document.getElementById('days').replaceChildren(
    ...days.map((d) => {
      const time = Date.parse(String(d.dimensions?.date).slice(0, 10));
      return el('li', '', Number.isFinite(time) ? weekday.format(time) : '?');
    }),
  );
}

function render() {
  const sum = (key) => days.reduce((total, d) => total + (Number(d.sum?.[key]) || 0), 0);
  const requests = sum('requests');
  document.getElementById('requests').textContent = count.format(requests);
  document.getElementById('cache').textContent =
    requests > 0 ? `${((sum('cachedRequests') / requests) * 100).toFixed(1)}%` : '–';
  document.getElementById('bytes').textContent = bytes(sum('bytes'));
  document.getElementById('threats').textContent = count.format(sum('threats'));
  renderChart();

  const byCountry = new Map();
  for (const d of days)
    for (const c of Array.isArray(d.sum?.countryMap) ? d.sum.countryMap : []) {
      const key = String(c?.clientCountryName ?? 'XX');
      const known = byCountry.get(key) ?? { requests: 0, threats: 0 };
      known.requests += Number(c?.requests) || 0;
      known.threats += Number(c?.threats) || 0;
      byCountry.set(key, known);
    }
  const top = [...byCountry.entries()].sort((a, b) => b[1].requests - a[1].requests).slice(0, 8);
  const list = document.getElementById('countries');
  if (top.length === 0) return list.replaceChildren(el('li', '', 'No traffic in these days.'));
  list.replaceChildren(
    ...top.map(([code, c]) => {
      const li = el('li');
      const share = requests > 0 ? (c.requests / requests) * 100 : 0;
      li.append(el('span', 'name', country(code)));
      li.append(
        el(
          'span',
          'side',
          `${share.toFixed(1)}%${c.threats > 0 ? ` · ${count.format(c.threats)} threats` : ''}`,
        ),
      );
      const meter = el('span', 'meter');
      const fill = el('span');
      fill.style.width = `${Math.min(share, 100).toFixed(1)}%`;
      meter.append(fill);
      li.append(meter);
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  const prop = String(dash.props.zone ?? '')
    .trim()
    .toLowerCase();
  try {
    const z = await findZone(prop);
    document.getElementById('zone').textContent = z.name;
    const day = (offset) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
    const res = await dash.fetch(`${API}/graphql`, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ query: QUERY, variables: { zone: z.id, from: day(6), to: day(0) } }),
    });
    if (!res.ok)
      return show(`Cloudflare answered ${res.status}. Check the token's Analytics Read access.`);
    const data = /** @type {any} */ (await res.json());
    if (Array.isArray(data.errors) && data.errors.length > 0)
      return show(`Cloudflare: ${String(data.errors[0]?.message ?? 'the query failed')}`);
    const found = data.data?.viewer?.zones?.[0]?.days;
    days = (Array.isArray(found) ? found : []).filter(Boolean);
    render();
  } catch (err) {
    dash.log('Cloudflare call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Cloudflare API token in settings.');
    show(
      err.code
        ? `Could not reach Cloudflare (${String(err.code)}).`
        : String(err.message ?? 'Cloudflare call failed.'),
    );
  }
}

for (const b of tabs)
  b.addEventListener('click', () => {
    metric = b.dataset.metric ?? 'requests';
    renderChart();
  });

dash.refresh(300, load);
dash.onProps(load);
