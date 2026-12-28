// Every 5 minutes one Cloudflare GraphQL Analytics call: today's requests, visitors, cached
// requests and threats for a zone, and requests per hour. The zone ID is looked up once.
const API = 'https://api.cloudflare.com/client/v4';
const HEADERS = {
  authorization: 'Bearer {{secrets.CLOUDFLARE_TOKEN}}',
  'content-type': 'application/json',
};
const QUERY = `query ($zone: string!, $date: Date!, $start: Time!, $end: Time!) {
  viewer { zones(filter: { zoneTag: $zone }) {
    today: httpRequests1dGroups(limit: 1, filter: { date: $date }) {
      sum { requests cachedRequests threats } uniq { uniques }
    }
    hours: httpRequests1hGroups(limit: 24, orderBy: [datetime_ASC], filter: { datetime_geq: $start, datetime_lt: $end }) {
      dimensions { datetime } sum { requests }
    }
  } }
}`;

const msg = document.getElementById('msg');
const count = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
let zone = { prop: null, id: '', name: '' };

const SVG_NS = 'http://www.w3.org/2000/svg';

/** An area line chart in a 300 × 80 box, scaled to the values; the SVG stretches to its width. */
function lineChart(svg, values, label) {
  const w = 300;
  const h = 80;
  const max = Math.max(...values, 1);
  const x = (i) => (values.length < 2 ? w : (i / (values.length - 1)) * w);
  const y = (v) => h - 2 - (v / max) * (h - 6);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = document.createElementNS(SVG_NS, 'path');
  area.setAttribute('class', 'area');
  area.setAttribute('d', values.length > 0 ? `${d} L${w},${h} L0,${h} Z` : '');
  const line = document.createElementNS(SVG_NS, 'path');
  line.setAttribute('class', 'line');
  line.setAttribute('d', d);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-label', label);
  svg.replaceChildren(area, line);
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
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

async function load() {
  msg.hidden = true;
  const prop = String(dash.props.zone ?? '')
    .trim()
    .toLowerCase();
  try {
    const z = await findZone(prop);
    document.getElementById('zone').textContent = z.name;
    const now = new Date();
    const date = now.toISOString().slice(0, 10);
    const res = await dash.fetch(`${API}/graphql`, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({
        query: QUERY,
        variables: { zone: z.id, date, start: `${date}T00:00:00Z`, end: now.toISOString() },
      }),
    });
    if (!res.ok)
      return show(`Cloudflare answered ${res.status}. Check the token's Analytics Read access.`);
    const data = /** @type {any} */ (await res.json());
    if (Array.isArray(data.errors) && data.errors.length > 0)
      return show(`Cloudflare: ${String(data.errors[0]?.message ?? 'the query failed')}`);
    const found = data.data?.viewer?.zones?.[0] ?? {};
    const today = found.today?.[0];
    const requests = Number(today?.sum?.requests) || 0;
    const cached = Number(today?.sum?.cachedRequests) || 0;
    document.getElementById('requests').textContent = count.format(requests);
    document.getElementById('visitors').textContent = count.format(
      Number(today?.uniq?.uniques) || 0,
    );
    const share = requests > 0 ? Math.round((cached / requests) * 100) : 0;
    document.getElementById('small').textContent =
      `${share}% from cache · ${count.format(Number(today?.sum?.threats) || 0)} threats stopped`;
    const hours = (Array.isArray(found.hours) ? found.hours : []).map(
      (h) => Number(h?.sum?.requests) || 0,
    );
    lineChart(
      document.getElementById('chart'),
      hours,
      hours.length > 0
        ? `Requests per hour today, up to ${count.format(Math.max(...hours))} an hour`
        : 'No requests yet today',
    );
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

dash.refresh(300, load);
dash.onProps(load);
