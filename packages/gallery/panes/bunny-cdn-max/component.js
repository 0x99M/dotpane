// Every 10 minutes: your bunny.net pull zones and, for the picked one, 30 days of bandwidth,
// requests, cache hit rate, errors and origin time, with a daily chart. The account balance is
// read once an hour. Purge cache posts to the API after a second click.
const API = 'https://api.bunny.net';
const AUTH = { accesskey: '{{secrets.BUNNY_KEY}}', accept: 'application/json' };
const SVG_NS = 'http://www.w3.org/2000/svg';
const METRICS = {
  bandwidth: ['BandwidthUsedChart', 'Bandwidth'],
  requests: ['RequestsServedChart', 'Requests'],
  errors: ['Error5xxChart', '5xx errors'],
};

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
const purge = /** @type {HTMLButtonElement} */ (document.getElementById('purge'));
const count = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const money = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });
let zones = [];
let picked = null;
let metric = 'bandwidth';
let billing = { at: 0, data: null };
const stats = new Map();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (['name'].includes(className)) node.dataset.dashPrivate = '';
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function why(err) {
  dash.log('bunny.net call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your bunny.net API key in settings.';
  return err.code ? `Could not reach bunny.net (${String(err.code)}).` : String(err.message);
}

function bytes(n) {
  const v = Number(n) || 0;
  if (v < 1000) return `${v} B`;
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let x = v / 1000;
  let i = 0;
  while (x >= 1000 && i < units.length - 1) {
    x /= 1000;
    i += 1;
  }
  return `${x >= 10 ? Math.round(x) : x.toFixed(1)} ${units[i]}`;
}

/** A bunny.net chart object ({ "2026-11-01T00:00:00Z": 123, … }) as values sorted by date. */
function series(chart) {
  return Object.entries(chart && typeof chart === 'object' ? chart : {})
    .filter(([k]) => Number.isFinite(Date.parse(k)))
    .sort(([a], [b]) => Date.parse(a) - Date.parse(b))
    .map(([k, v]) => ({ date: k, value: Number(v) || 0 }));
}

const sum = (chart) => series(chart).reduce((a, p) => a + p.value, 0);

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw new Error(`bunny.net answered ${res.status}. Check the API key.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function readBilling() {
  if (billing.data && Date.now() - billing.at < 3600000) return;
  try {
    billing = { at: Date.now(), data: await get('/billing') };
  } catch (err) {
    dash.log('bunny.net billing failed:', err.code ?? err.message);
  }
}

async function readStats(id, force) {
  const known = stats.get(id);
  if (!force && known && Date.now() - known.at < 600000) return;
  try {
    const data = await get(`/statistics?pullZone=${encodeURIComponent(id)}&loadErrors=true`);
    stats.set(id, { at: Date.now(), data });
  } catch (err) {
    stats.set(id, { at: Date.now(), data: null, error: why(err) });
  }
}

function chart(data) {
  const svg = document.getElementById('chart');
  const [key, label] = METRICS[metric];
  const points = series(data?.[key]);
  const values = points.map((p) => p.value);
  const w = 300;
  const h = 70;
  const max = Math.max(...values, 1);
  const x = (i) => (values.length < 2 ? w : (i / (values.length - 1)) * w);
  const y = (v) => h - 2 - (v / max) * (h - 6);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = document.createElementNS(SVG_NS, 'path');
  area.setAttribute('class', 'area');
  area.setAttribute('d', values.length > 1 ? `${d} L${w},${h} L0,${h} Z` : '');
  const line = document.createElementNS(SVG_NS, 'path');
  line.setAttribute('class', metric === 'errors' ? 'line bad' : 'line');
  line.setAttribute('d', values.length > 1 ? d : '');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  const total = values.reduce((a, v) => a + v, 0);
  const shown = metric === 'bandwidth' ? bytes(total) : count.format(total);
  svg.setAttribute('aria-label', `${label} per day for ${values.length} days, ${shown} in total`);
  document.getElementById('chart-label').textContent =
    `${label} per day · ${shown} in ${values.length} days`;
  svg.replaceChildren(area, line);
}

function renderDetail() {
  const z = zones.find((x) => x.Id === picked);
  if (!z) return;
  const tone = z.Suspended ? 'bad' : z.Enabled === false ? 'off' : 'ok';
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(z.Name ?? z.Id);
  const state = document.getElementById('state');
  state.textContent = z.Suspended ? 'Suspended' : z.Enabled === false ? 'Disabled' : 'Active';
  state.dataset.tone = tone;
  const hosts = (Array.isArray(z.Hostnames) ? z.Hostnames : []).map((h) => String(h?.Value ?? ''));
  const regions = [
    ['EU', z.EnableGeoZoneEU],
    ['US', z.EnableGeoZoneUS],
    ['Asia', z.EnableGeoZoneASIA],
    ['SA', z.EnableGeoZoneSA],
    ['Africa', z.EnableGeoZoneAF],
  ]
    .filter(([, on]) => on)
    .map(([n]) => n);
  document.getElementById('specs').textContent = [
    hosts.filter(Boolean).join(', '),
    z.OriginUrl ? `origin ${String(z.OriginUrl).replace(/^https?:\/\//u, '')}` : '',
    regions.length ? regions.join(', ') : '',
    z.EnableOriginShield ? 'origin shield on' : '',
    `${bytes(z.MonthlyBandwidthUsed)} · ${money.format(Number(z.MonthlyCharges) || 0)} this month`,
  ]
    .filter(Boolean)
    .join(' · ');
  for (const tab of document.querySelectorAll('#tabs button'))
    tab.setAttribute('aria-selected', String(tab.getAttribute('data-metric') === metric));
  purge.textContent = 'Purge cache';
  purge.dataset.armed = 'false';
  const s = stats.get(z.Id);
  const data = s?.data ?? {};
  document.getElementById('z-bandwidth').textContent = bytes(data.TotalBandwidthUsed);
  document.getElementById('z-requests').textContent = count.format(
    Number(data.TotalRequestsServed) || 0,
  );
  const hit = Number(data.CacheHitRate);
  document.getElementById('z-hit').textContent = Number.isFinite(hit) ? `${hit.toFixed(1)}%` : '–';
  document.getElementById('z-origin').textContent = Number.isFinite(
    Number(data.AverageOriginResponseTime),
  )
    ? `${Math.round(Number(data.AverageOriginResponseTime))} ms`
    : '–';
  document.getElementById('z-4xx').textContent = count.format(sum(data.Error4xxChart));
  document.getElementById('z-5xx').textContent = count.format(sum(data.Error5xxChart));
  document.getElementById('zone-note').textContent = s?.error ?? '';
  chart(data);
}

function render() {
  const b = billing.data ?? {};
  document.getElementById('summary').textContent = [
    `${zones.length} ${zones.length === 1 ? 'zone' : 'zones'}`,
    Number.isFinite(Number(b.ThisMonthCharges)) && billing.data
      ? `${money.format(Number(b.ThisMonthCharges))} this month`
      : '',
    Number.isFinite(Number(b.Balance)) && billing.data
      ? `balance ${money.format(Number(b.Balance))}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (zones.length === 0) {
    document.getElementById('name').textContent = 'No pull zones on this account';
    purge.hidden = true;
    return;
  }
  picker.replaceChildren(
    ...zones.map((z) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(z.Id === picked));
      const dot = el('span', 'dot');
      dot.dataset.tone = z.Suspended ? 'bad' : z.Enabled === false ? 'off' : 'ok';
      button.append(
        dot,
        el('span', 'name', String(z.Name ?? z.Id)),
        el('span', 'side', bytes(z.MonthlyBandwidthUsed)),
      );
      button.addEventListener('click', async () => {
        picked = z.Id;
        note.textContent = '';
        render();
        await readStats(z.Id, false);
        render();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

for (const tab of document.querySelectorAll('#tabs button'))
  tab.addEventListener('click', () => {
    metric = tab.getAttribute('data-metric') ?? 'bandwidth';
    render();
  });

purge.addEventListener('click', async () => {
  const z = zones.find((x) => x.Id === picked);
  if (!z) return;
  if (purge.dataset.armed !== 'true') {
    purge.dataset.armed = 'true';
    purge.textContent = `Click again to purge ${String(z.Name)}`;
    return;
  }
  purge.disabled = true;
  purge.textContent = 'Sending…';
  try {
    const res = await dash.fetch(`${API}/pullzone/${encodeURIComponent(z.Id)}/purgeCache`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: '{}',
    });
    note.textContent = res.ok
      ? `Cache purged for ${String(z.Name)}.`
      : `bunny.net answered ${res.status}. The key may not allow this.`;
  } catch (err) {
    note.textContent = why(err);
  }
  purge.disabled = false;
  render();
});

async function load() {
  msg.hidden = true;
  try {
    const [data] = await Promise.all([get('/pullzone'), readBilling()]);
    const rows = Array.isArray(data) ? data : Array.isArray(data?.Items) ? data.Items : [];
    zones = rows.filter((z) => z?.Id !== undefined);
    zones.sort(
      (a, b) => (Number(b.MonthlyBandwidthUsed) || 0) - (Number(a.MonthlyBandwidthUsed) || 0),
    );
    if (!zones.some((z) => z.Id === picked)) picked = zones[0]?.Id ?? null;
    if (picked !== null) await readStats(picked, true);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
