// A Search Console property against the period before, and a table of its queries, pages,
// countries or devices, once an hour. Google's private APIs take a token that lasts an hour, not
// a fixed key: the {{google:…}} placeholder (FR-07.10) is filled in on the server with a read-only
// token made from the service account key file bound to GSC_KEY.
const note = document.getElementById('note');
const rows = document.getElementById('rows');
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);
const DAY_MS = 86_400_000;
const HEADERS = {
  authorization: 'Bearer {{google:GSC_KEY:webmasters.readonly}}',
  'content-type': 'application/json',
  accept: 'application/json',
};
const SITE = /^(?:sc-domain:[a-z0-9.-]+|https?:\/\/[^\s/]+\/\S*)$/iu;
const WHAT = { query: 'Query', page: 'Page', country: 'Country', device: 'Device' };
const fmt = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
// Search Console counts its days in Pacific time.
const pacific = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
let dim = 'query';
/** What the table was last asked for, so a tab opened twice in the hour asks once. */
let asked = { key: '', byDim: new Map() };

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

const say = (err) => {
  note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
};

function el(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

const iso = (t) => new Date(t).toISOString().slice(0, 10);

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

/** "+12%" against the period before, with its direction; nothing when there is no before. */
function change(id, now, before) {
  const node = document.getElementById(id);
  if (!(before > 0)) {
    node.textContent = '';
    delete node.dataset.way;
    return;
  }
  const share = (now - before) / before;
  node.textContent = `${share >= 0 ? '+' : '−'}${Math.abs(share * 100).toFixed(0)}% on before`;
  node.dataset.way = share >= 0 ? 'up' : 'down';
}

function totals(now, before) {
  const n = (row, name) => Number(row?.[name]) || 0;
  document.getElementById('clicks').textContent = compact.format(n(now, 'clicks'));
  document.getElementById('impressions').textContent = compact.format(n(now, 'impressions'));
  document.getElementById('ctr').textContent =
    n(now, 'impressions') > 0 ? `${(n(now, 'ctr') * 100).toFixed(1)}%` : '–';
  document.getElementById('position').textContent =
    n(now, 'impressions') > 0 ? n(now, 'position').toFixed(1) : '–';
  change('clicks-d', n(now, 'clicks'), n(before, 'clicks'));
  change('impressions-d', n(now, 'impressions'), n(before, 'impressions'));
}

/** A row's name: a country as its code in capitals, a device in lower case, the rest as sent. */
function label(key) {
  if (dim === 'country') return key.toUpperCase();
  if (dim === 'device') return key.charAt(0) + key.slice(1).toLowerCase();
  return key;
}

function table(list) {
  document.getElementById('what').textContent = WHAT[dim];
  rows.replaceChildren(
    ...list
      .filter((r) => typeof r?.keys?.[0] === 'string')
      .map((r) => {
        const tr = document.createElement('tr');
        const name = el('td', label(r.keys[0]));
        name.title = r.keys[0];
        const impressions = Number(r.impressions) || 0;
        tr.append(
          name,
          el('td', fmt.format(Number(r.clicks) || 0)),
          el('td', fmt.format(impressions)),
          el('td', impressions > 0 ? `${((Number(r.ctr) || 0) * 100).toFixed(1)}%` : '–'),
          el('td', impressions > 0 ? (Number(r.position) || 0).toFixed(1) : '–'),
        );
        return tr;
      }),
  );
}

function settings() {
  const site = String(dash.props.site ?? '').trim();
  const days = [7, 28, 90].includes(Number(dash.props.days)) ? Number(dash.props.days) : 28;
  const end = Date.parse(`${pacific.format(new Date())}T00:00:00Z`);
  const start = end - (days - 1) * DAY_MS;
  // `all` includes the last days, which Google may still correct.
  const period = { startDate: iso(start), endDate: iso(end), type: 'web', dataState: 'all' };
  const before = {
    ...period,
    startDate: iso(start - days * DAY_MS),
    endDate: iso(start - DAY_MS),
  };
  return { site, days, period, before };
}

/** The table for the open tab: asked once for a site and period, then kept until the next hour. */
async function showTable(fresh) {
  const { site, period } = settings();
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.dim === dim));
  const key = `${site} ${period.startDate} ${period.endDate}`;
  if (fresh || asked.key !== key) asked = { key, byDim: new Map() };
  if (!asked.byDim.has(dim))
    asked.byDim.set(
      dim,
      query(site, 'keys,clicks,impressions,ctr,position', {
        ...period,
        dimensions: [dim],
        rowLimit: 25,
      }),
    );
  const wanted = dim;
  try {
    const list = await asked.byDim.get(wanted);
    if (wanted === dim) table(list);
  } catch (err) {
    asked.byDim.delete(wanted);
    say(err);
  }
}

async function load() {
  const { site, days, period, before } = settings();
  document.getElementById('title').textContent = `Search · ${String(days)} days`;
  document.getElementById('site').textContent = site.replace(/^sc-domain:|^https?:\/\//u, '');
  if (!SITE.test(site)) {
    note.textContent =
      'Set the property in the pane settings, as Search Console names it: https://www.example.com/ or sc-domain:example.com';
    return;
  }
  note.textContent = '';
  try {
    const [now, earlier] = await Promise.all([
      query(site, 'clicks,impressions,ctr,position', period),
      query(site, 'clicks,impressions', before),
    ]);
    totals(now[0], earlier[0]);
    await showTable(true);
    if (note.textContent === '') note.textContent = 'Top 25 by clicks · days in Pacific time';
  } catch (err) {
    say(err);
  }
}

for (const tab of tabs)
  tab.addEventListener('click', () => {
    dim = tab.dataset.dim ?? 'query';
    void showTable(false);
  });

dash.refresh(3600, load);
dash.onProps(load);
