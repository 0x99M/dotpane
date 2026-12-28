// Up to 60 EV charging locations around a place from Open Charge Map with the user's own key: a
// map and a list filtered by power and plug, and every connector of the picked location.
const API = 'https://api.openchargemap.io/v3/poi/';
const SVG = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const map = $('map');

/** @type {any[]} */
let pois = [];
let center = { lat: 51.5074, lon: -0.1278, radius: 5 };
let minKw = 0;
let plugFilter = '';
let picked = -1;
let problem = '';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(name, attrs) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function num(v, fallback, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function plug(title) {
  const t = String(title ?? '').trim();
  return t.replace(/\s*\(.*\)\s*$/, '') || t;
}

function shape(p) {
  const conns = (Array.isArray(p?.Connections) ? p.Connections : []).map((c) => ({
    type: String(c?.ConnectionType?.Title ?? ''),
    kw: Number(c?.PowerKW),
    qty: Number(c?.Quantity) > 0 ? Number(c.Quantity) : 1,
    current: String(c?.CurrentType?.Title ?? ''),
    up: c?.StatusType?.IsOperational,
    status: String(c?.StatusType?.Title ?? ''),
  }));
  const a = p.AddressInfo ?? {};
  return {
    id: Number(p.ID),
    title: String(a.Title ?? a.AddressLine1 ?? 'Charging location'),
    address: [a.AddressLine1, a.Town, a.Postcode]
      .filter((x) => typeof x === 'string' && x)
      .join(', '),
    lat: Number(a.Latitude),
    lon: Number(a.Longitude),
    km: Number(a.Distance),
    conns,
    kw: Math.max(0, ...conns.map((c) => c.kw).filter(Number.isFinite)),
    points: Number(p.NumberOfPoints) || conns.reduce((s, c) => s + c.qty, 0),
    up: p?.StatusType?.IsOperational,
    status: String(p?.StatusType?.Title ?? ''),
    operator: String(p?.OperatorInfo?.Title ?? ''),
    usage: String(p?.UsageType?.Title ?? ''),
    cost: String(p?.UsageCost ?? ''),
    checked: Date.parse(String(p?.DateLastStatusUpdate ?? p?.DateLastVerified ?? '')),
    provider: String(p?.DataProvider?.Title ?? ''),
  };
}

async function load() {
  const lat = num(dash.props.latitude, 51.5074, -90, 90);
  const lon = num(dash.props.longitude, -0.1278, -180, 180);
  const radius = num(dash.props.distance, 5, 1, 50);
  center = { lat, lon, radius };
  $('place').textContent = String(dash.props.place ?? '').trim() || 'Charger finder';
  const url =
    `${API}?output=json&latitude=${lat.toFixed(5)}&longitude=${lon.toFixed(5)}` +
    `&distance=${radius}&distanceunit=km&maxresults=60&verbose=false&client=dotpane`;
  problem = '';
  try {
    const res = await dash.fetch(url, {
      headers: { 'X-API-Key': '{{secrets.OCM_API_KEY}}' },
      cache: 1800,
    });
    if (res.status === 401 || res.status === 403)
      throw new Error(`Open Charge Map answered ${res.status} — check the API key.`);
    if (!res.ok) throw new Error(`Open Charge Map answered ${res.status}.`);
    /** @type {any} */
    const json = await res.json();
    pois = (Array.isArray(json) ? json : [])
      .filter((p) => p?.AddressInfo)
      .map(shape)
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))
      .sort((a, b) => (a.km || 0) - (b.km || 0));
  } catch (err) {
    dash.log('charger finder failed:', err?.code ?? String(err));
    problem =
      err?.name === 'DashError'
        ? `Could not reach Open Charge Map (${err.code}).`
        : String(err?.message ?? 'Open Charge Map sent something unexpected.');
  }
  picked = -1;
  render();
}

function shown() {
  return pois.filter(
    (p) =>
      p.kw >= minKw &&
      (!plugFilter || p.conns.some((c) => c.type.toLowerCase().includes(plugFilter))),
  );
}

function drawMap(list) {
  map.replaceChildren(
    svg('circle', { class: 'disc', cx: 150, cy: 150, r: 140 }),
    svg('circle', { class: 'ring', cx: 150, cy: 150, r: 70 }),
    svg('line', { class: 'cross', x1: 144, x2: 156, y1: 150, y2: 150 }),
    svg('line', { class: 'cross', x1: 150, x2: 150, y1: 144, y2: 156 }),
  );
  const k = Math.cos((center.lat * Math.PI) / 180);
  for (const p of list) {
    const x = 150 + (((p.lon - center.lon) * 111.32 * k) / center.radius) * 140;
    const y = 150 - (((p.lat - center.lat) * 111.32) / center.radius) * 140;
    const cls = p.up === false ? 'down' : p.kw >= 50 ? 'fast' : '';
    const dot = svg('circle', {
      class: `poi ${cls}${p.id === picked ? ' picked' : ''}`,
      cx: x.toFixed(1),
      cy: y.toFixed(1),
      r: p.kw >= 50 ? 6 : 4.5,
      tabindex: 0,
      role: 'button',
      'aria-label': `${p.title}, ${Math.round(p.kw)} kW`,
    });
    dot.addEventListener('click', () => pick(p.id));
    dot.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') pick(p.id);
    });
    map.append(dot);
  }
  map.setAttribute(
    'aria-label',
    `Map of ${list.length} charging locations within ${center.radius} km`,
  );
}

function drawList(list) {
  const box = $('list');
  if (list.length === 0) {
    box.replaceChildren(
      el(
        'li',
        'empty',
        problem ||
          (pois.length ? 'None match the filters.' : 'No charging locations in this radius.'),
      ),
    );
    return;
  }
  box.replaceChildren(
    ...list.map((p) => {
      const li = el('li');
      const b = /** @type {HTMLButtonElement} */ (el('button'));
      b.type = 'button';
      b.setAttribute('aria-current', String(p.id === picked));
      const km = Number.isFinite(p.km) ? `${p.km < 1 ? p.km.toFixed(2) : p.km.toFixed(1)} km` : '';
      const state = p.up === false ? 'not working' : '';
      b.append(
        el('span', 'name', p.title),
        el('span', 'kw', p.kw > 0 ? `${Math.round(p.kw)} kW` : '–'),
        el('span', 'small', [km, `${p.points} pt`, state].filter(Boolean).join(' · ')),
      );
      b.addEventListener('click', () => pick(p.id));
      li.append(b);
      return li;
    }),
  );
}

function drawDetail() {
  const box = $('detail');
  const p = pois.find((x) => x.id === picked);
  if (!p) {
    box.replaceChildren(
      el('p', 'muted', problem ? '' : 'Pick a location on the map or in the list.'),
    );
    return;
  }
  const facts = [
    p.address,
    p.operator && p.operator !== '(Unknown Operator)' ? p.operator : '',
    p.usage,
    p.cost ? `Cost: ${p.cost}` : '',
    Number.isFinite(p.checked) ? `Status updated ${new Date(p.checked).toLocaleDateString()}` : '',
  ].filter(Boolean);
  const table = el('table', 'conns');
  const head = el('tr');
  for (const h of ['Connector', 'kW', 'No.', 'Status']) head.append(el('th', '', h));
  table.append(head);
  for (const c of p.conns) {
    const tr = el('tr');
    tr.append(
      el('td', '', plug(c.type) || 'Unknown'),
      el('td', '', Number.isFinite(c.kw) ? String(Math.round(c.kw)) : '–'),
      el('td', '', String(c.qty)),
      el('td', c.up === true ? 'ok' : c.up === false ? 'bad' : '', c.status || 'Unknown'),
    );
    table.append(tr);
  }
  const open = /** @type {HTMLButtonElement} */ (el('button', 'open', 'Open on Open Charge Map'));
  open.type = 'button';
  open.addEventListener('click', () => {
    if (Number.isInteger(p.id))
      void dash.openLink(`https://openchargemap.org/site/poi/details/${p.id}`);
  });
  box.replaceChildren(
    el('h2', '', p.title),
    ...facts.map((f) => el('p', '', f)),
    table,
    p.provider ? el('p', 'muted', `Data: ${p.provider}`) : '',
    open,
  );
}

function pick(id) {
  picked = picked === id ? -1 : id;
  render();
}

function render() {
  for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('[data-kw]')
  ))
    b.setAttribute('aria-pressed', String(Number(b.dataset.kw) === minKw));
  for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('[data-plug]')
  ))
    b.setAttribute('aria-pressed', String((b.dataset.plug ?? '') === plugFilter));
  const list = shown();
  if (picked >= 0 && !list.some((p) => p.id === picked)) picked = -1;
  if (picked < 0 && list.length) picked = list[0].id;
  $('count').textContent = problem ? '' : `${list.length} of ${pois.length} · ${center.radius} km`;
  drawMap(list);
  drawList(list);
  drawDetail();
}

for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('[data-kw]')
))
  b.addEventListener('click', () => {
    minKw = Number(b.dataset.kw) || 0;
    render();
  });
for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('[data-plug]')
))
  b.addEventListener('click', () => {
    plugFilter = b.dataset.plug ?? '';
    render();
  });

dash.refresh(1800, load);
dash.onProps(load);
