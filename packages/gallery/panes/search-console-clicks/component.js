// A Search Console property's clicks over the last 7, 28 or 90 days, once an hour (two calls):
// each day's clicks and impressions, and the top queries or pages. Google's private APIs take a
// token that lasts an hour, not a fixed key: the {{google:…}} placeholder (FR-07.10) is filled in
// on the server with a read-only token made from the service account key file bound to GSC_KEY.
const note = document.getElementById('note');
const chart = document.getElementById('chart');
const top = document.getElementById('top');
const SVG = 'http://www.w3.org/2000/svg';
const DAY_MS = 86_400_000;
const HEADERS = {
  authorization: 'Bearer {{google:GSC_KEY:webmasters.readonly}}',
  'content-type': 'application/json',
  accept: 'application/json',
};
const SITE = /^(?:sc-domain:[a-z0-9.-]+|https?:\/\/[^\s/]+\/\S*)$/iu;
const fmt = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
// Search Console counts its days in Pacific time.
const pacific = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function problem(status) {
  if (status === 401) return 'Google answered 401 — check the key file';
  if (status === 403)
    return 'Google answered 403 — add the service account’s email as a user of this property in Search Console, and turn on the Search Console API in its project';
  if (status === 404 || status === 400)
    return `Google answered ${String(status)} — check the property in the pane settings`;
  if (status === 429) return 'Google is limiting calls — trying again later';
  return `Google answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add your Google key file in the pane settings';
    case 'PROXY_SECRET_HOST_MISMATCH':
      return 'Allow www.googleapis.com for the key on the Keys page';
    case 'VALIDATION_FAILED':
      return 'The key is not a Google service account key file (the JSON from Google Cloud)';
    case 'PROXY_UPSTREAM_ERROR':
      return 'Google did not accept the key file — check that the key still exists in Google Cloud';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Google took too long to answer';
    default:
      return err?.code
        ? `Could not reach Google (${String(err.code)})`
        : 'Could not read Google’s answer';
  }
}

function svg(tag, attrs) {
  const node = /** @type {SVGElement} */ (document.createElementNS(SVG, tag));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const iso = (t) => new Date(t).toISOString().slice(0, 10);

/** The period: `days` days ending today, by Search Console's calendar. */
function range(days) {
  const end = Date.parse(`${pacific.format(new Date())}T00:00:00Z`);
  return { start: end - (days - 1) * DAY_MS, end };
}

/** One question to Search Console; `fields` names the parts of each row the pane uses. */
async function query(site, fields, body) {
  const res = await dash.fetch(
    `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query?fields=${encodeURIComponent(`rows(${fields})`)}`,
    { method: 'POST', headers: HEADERS, body: JSON.stringify(body) },
  );
  if (!res.ok) throw new Error(problem(res.status));
  /** @type {any} */
  const data = await res.json();
  return Array.isArray(data?.rows) ? data.rows : [];
}

/** One entry per day of the period: Search Console leaves out days with nothing. */
function series(rows, start, days) {
  const byDay = new Map(
    rows.map((r) => [
      String(r?.keys?.[0] ?? '').slice(0, 10),
      {
        clicks: Number(r?.clicks) || 0,
        impressions: Number(r?.impressions) || 0,
        position: Number(r?.position) || 0,
      },
    ]),
  );
  return Array.from({ length: days }, (_, i) => {
    const t = start + i * DAY_MS;
    return { t, ...(byDay.get(iso(t)) ?? { clicks: 0, impressions: 0, position: 0 }) };
  });
}

function draw(list) {
  const most = Math.max(1, ...list.map((d) => d.clicks));
  const w = 280 / list.length;
  const best = list.reduce((a, b, i) => (b.clicks > list[a].clicks ? i : a), 0);
  chart.replaceChildren(
    ...list.map((d, i) => {
      const h = (d.clicks / most) * 92;
      const rect = svg('rect', {
        x: (i * w + w * 0.15).toFixed(2),
        y: (100 - h).toFixed(2),
        width: (w * 0.7).toFixed(2),
        height: Math.max(h, 0.5).toFixed(2),
        class: i === best && d.clicks > 0 ? 'hot' : 'col',
      });
      const title = svg('title', {});
      title.textContent = `${day.format(d.t)}: ${fmt.format(d.clicks)} clicks, ${fmt.format(d.impressions)} impressions`;
      rect.append(title);
      return rect;
    }),
  );
  chart.setAttribute(
    'aria-label',
    `Clicks per day from ${day.format(list[0].t)} to ${day.format(list.at(-1).t)}; best ${day.format(list[best].t)} with ${fmt.format(list[best].clicks)}`,
  );
}

function totals(list) {
  const clicks = list.reduce((n, d) => n + d.clicks, 0);
  const impressions = list.reduce((n, d) => n + d.impressions, 0);
  // The average position of the period: each day's, weighted by its impressions.
  const weighted = list.reduce((n, d) => n + d.position * d.impressions, 0);
  document.getElementById('clicks').textContent = compact.format(clicks);
  document.getElementById('impressions').textContent = compact.format(impressions);
  document.getElementById('ctr').textContent =
    impressions > 0 ? `${((clicks / impressions) * 100).toFixed(1)}%` : '–';
  document.getElementById('position').textContent =
    impressions > 0 ? (weighted / impressions).toFixed(1) : '–';
}

function list(rows) {
  top.replaceChildren(
    ...rows
      .filter((r) => typeof r?.keys?.[0] === 'string')
      .map((r) => {
        const li = el('li');
        const key = el('span', 'key', r.keys[0]);
        key.title = r.keys[0];
        li.append(key, el('span', 'n', fmt.format(Number(r.clicks) || 0)));
        return li;
      }),
  );
}

async function load() {
  const site = String(dash.props.site ?? '').trim();
  const days = [7, 28, 90].includes(Number(dash.props.days)) ? Number(dash.props.days) : 28;
  const pages = dash.props.list === 'Pages';
  document.getElementById('title').textContent = `Search clicks · ${String(days)} days`;
  document.getElementById('site').textContent = site.replace(/^sc-domain:|^https?:\/\//u, '');
  if (!SITE.test(site)) {
    note.textContent =
      'Set the property in the pane settings, as Search Console names it: https://www.example.com/ or sc-domain:example.com';
    return;
  }
  const { start, end } = range(days);
  // `all` includes the last days, which Google may still correct.
  const period = { startDate: iso(start), endDate: iso(end), type: 'web', dataState: 'all' };
  try {
    const [daily, best] = await Promise.all([
      query(site, 'keys,clicks,impressions,position', {
        ...period,
        dimensions: ['date'],
        rowLimit: days,
      }),
      query(site, 'keys,clicks', {
        ...period,
        dimensions: [pages ? 'page' : 'query'],
        rowLimit: 8,
      }),
    ]);
    const each = series(daily, start, days);
    totals(each);
    draw(each);
    list(best);
    note.textContent = `Top ${pages ? 'pages' : 'queries'} by clicks · days in Pacific time`;
  } catch (err) {
    note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
