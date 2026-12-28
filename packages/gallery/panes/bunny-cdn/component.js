// Every 10 minutes: your bunny.net pull zones with this month's bandwidth and charges. The
// account's 30-day bandwidth, requests and cache hit rate are read every 30 minutes.
const API = 'https://api.bunny.net';
const AUTH = { accesskey: '{{secrets.BUNNY_KEY}}', accept: 'application/json' };

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const count = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const money = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });
let stats = { at: 0, data: null };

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

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw new Error(`bunny.net answered ${res.status}. Check the API key.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function readStats() {
  if (stats.data && Date.now() - stats.at < 1800000) return;
  try {
    stats = { at: Date.now(), data: await get('/statistics') };
  } catch (err) {
    dash.log('bunny.net statistics failed:', err.code ?? err.message);
  }
}

function render(zones) {
  const s = stats.data ?? {};
  document.getElementById('bandwidth').textContent = bytes(s.TotalBandwidthUsed);
  document.getElementById('requests').textContent = count.format(
    Number(s.TotalRequestsServed) || 0,
  );
  const hit = Number(s.CacheHitRate);
  document.getElementById('hit').textContent = Number.isFinite(hit) ? `${hit.toFixed(1)}%` : '–';
  const charges = zones.reduce((a, z) => a + (Number(z.MonthlyCharges) || 0), 0);
  document.getElementById('summary').textContent = [
    `${zones.length} ${zones.length === 1 ? 'zone' : 'zones'}`,
    `${money.format(charges)} this month`,
  ].join(' · ');
  if (zones.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No pull zones on this account.'));
  list.replaceChildren(
    ...zones.map((z) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = z.Suspended ? 'bad' : z.Enabled === false ? 'off' : 'ok';
      const hosts = (Array.isArray(z.Hostnames) ? z.Hostnames : [])
        .filter((h) => h?.Value && !h.IsSystemHostname)
        .map((h) => String(h.Value));
      const system = (Array.isArray(z.Hostnames) ? z.Hostnames : []).find(
        (h) => h?.IsSystemHostname,
      );
      li.append(
        dot,
        el('span', 'name', String(z.Name ?? z.Id)),
        el('span', 'side', bytes(z.MonthlyBandwidthUsed)),
        el(
          'span',
          'sub',
          [
            z.Suspended ? 'Suspended' : z.Enabled === false ? 'Disabled' : '',
            money.format(Number(z.MonthlyCharges) || 0),
            hosts[0] ?? String(system?.Value ?? ''),
            String(z.OriginUrl ?? '').replace(/^https?:\/\//u, ''),
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const [data] = await Promise.all([get('/pullzone'), readStats()]);
    const rows = Array.isArray(data) ? data : Array.isArray(data?.Items) ? data.Items : [];
    const zones = rows.filter((z) => z?.Id !== undefined);
    zones.sort(
      (a, b) => (Number(b.MonthlyBandwidthUsed) || 0) - (Number(a.MonthlyBandwidthUsed) || 0),
    );
    render(zones);
  } catch (err) {
    dash.log('bunny.net call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your bunny.net API key in settings.');
    show(err.code ? `Could not reach bunny.net (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(load);
