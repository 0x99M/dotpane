// A bike-share station map from the system's open GBFS feed (no key): your stations with bikes,
// e-bikes, docks and a 24-hour history, the nearest stations with bikes or docks, and a dot map.
const cardsEl = document.getElementById('cards');
const mapEl = document.getElementById('map');
const note = document.getElementById('note');
const updated = document.getElementById('updated');
const title = document.getElementById('title');

const LYFT = (code) => `https://gbfs.lyft.com/gbfs/2.3/${code}/en`;
const SYSTEMS = {
  'Citi Bike (New York)': LYFT('bkn'),
  'Bay Wheels (San Francisco)': LYFT('bay'),
  'Divvy (Chicago)': LYFT('chi'),
  'Bluebikes (Boston)': LYFT('bos'),
  'Biketown (Portland)': LYFT('pdx'),
  "Vélib' Métropole (Paris)":
    'https://velib-metropole-opendata.smovengo.cloud/opendata/Velib_Metropole',
};
const RADIUS = { '300 m': 300, '600 m': 600, '1 km': 1000 };
const SVG = 'http://www.w3.org/2000/svg';
/** History points are [unix seconds, bikes, docks]. */
const DAY = 24 * 3600;

let info = [];
let infoFor = '';
let infoAt = 0;
let status = new Map();
let history = {};
let fetchedAt = 0;

function system() {
  const name = String(dash.props.system ?? '');
  return SYSTEMS[name] ? name : 'Citi Bike (New York)';
}

async function feed(base, name, cache) {
  const res = await dash.fetch(`${base}/${name}.json`, { cache });
  if (!res.ok) throw new Error(`${name} answered ${res.status}`);
  /** @type {any} */
  const json = await res.json();
  return Array.isArray(json?.data?.stations) ? json.data.stations : [];
}

function counts(id) {
  const st = status.get(String(id)) ?? {};
  const bikes = Number(st.num_bikes_available) || 0;
  let e = Number(st.num_ebikes_available);
  if (!Number.isFinite(e)) {
    e = 0;
    for (const t of Array.isArray(st.num_bikes_available_types) ? st.num_bikes_available_types : [])
      e += Number(t?.ebike) || 0;
  }
  e = Math.min(bikes, e);
  return {
    bikes,
    classic: bikes - e,
    ebikes: e,
    docks: Number(st.num_docks_available) || 0,
    open: st.is_installed !== 0 && st.is_renting !== 0,
  };
}

/** Metres between two stations (equirectangular is plenty at city scale). */
function metres(a, b) {
  const k = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot((a.lat - b.lat) * 111320, (a.lon - b.lon) * 111320 * k);
}

function mine() {
  const raw = Array.isArray(dash.props.stations) ? dash.props.stations : [];
  const out = [];
  for (const text of raw
    .map((s) =>
      String(s ?? '')
        .trim()
        .toLowerCase(),
    )
    .filter(Boolean)) {
    const exact = info.find((s) => String(s?.name ?? '').toLowerCase() === text);
    const hit =
      exact ??
      info.find((s) =>
        String(s?.name ?? '')
          .toLowerCase()
          .includes(text),
      );
    if (hit && !out.includes(hit)) out.push(hit);
  }
  return out.slice(0, 5);
}

async function load() {
  const sys = system();
  const base = SYSTEMS[sys];
  title.textContent = sys;
  try {
    if (infoFor !== sys || Date.now() - infoAt > 6 * 3600000) {
      info = (await feed(base, 'station_information', 3600)).filter(
        (s) => Number.isFinite(s?.lat) && Number.isFinite(s?.lon) && s?.name,
      );
      infoFor = sys;
      infoAt = Date.now();
    }
    status = new Map(
      (await feed(base, 'station_status', 300)).map((s) => [String(s?.station_id), s]),
    );
    fetchedAt = Date.now();
    note.textContent = mine().length ? '' : 'None of your station names were found in this system.';
    await remember();
  } catch (err) {
    dash.log('GBFS call failed:', err?.code ?? err);
    note.textContent = 'Could not reach the bike-share feed.';
  }
  render();
}

/** Keeps a 24-hour history of bikes and docks for your stations in this pane's storage. */
async function remember() {
  const stored = await dash.storage.get('history').catch(() => undefined);
  history = stored && typeof stored === 'object' ? /** @type {any} */ (stored) : {};
  const now = Math.floor(Date.now() / 1000);
  const keep = {};
  for (const s of mine()) {
    const id = `${infoFor}|${s.station_id}`;
    const c = counts(s.station_id);
    const list = (Array.isArray(history[id]) ? history[id] : []).filter(
      (p) => Array.isArray(p) && now - p[0] < DAY,
    );
    const last = list[list.length - 1];
    if (!last || now - last[0] > 5 * 60) list.push([now, c.bikes, c.docks]);
    keep[id] = list.slice(-160);
  }
  history = keep;
  await dash.storage
    .set('history', keep)
    .catch((err) => dash.log('Could not save history:', err?.code ?? err));
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attrs) {
  const node = /** @type {SVGElement} */ (document.createElementNS(SVG, tag));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function spark(points) {
  const box = svg('svg', { viewBox: '0 0 120 28', class: 'spark', role: 'img' });
  if (points.length < 2) {
    box.setAttribute('aria-label', 'History starts with the next refresh');
    const t = svg('text', { x: 0, y: 18, class: 'hint' });
    t.textContent = 'History builds up over the day';
    box.append(t);
    return box;
  }
  const t0 = points[0][0];
  const span = Math.max(1, points[points.length - 1][0] - t0);
  const top = Math.max(1, ...points.map((p) => p[1] + p[2]));
  const xy = (p, v) => `${((p[0] - t0) / span) * 118 + 1},${27 - (v / top) * 25}`;
  box.append(
    svg('polyline', { points: points.map((p) => xy(p, p[1])).join(' '), class: 'bikes' }),
    svg('polyline', { points: points.map((p) => xy(p, p[2])).join(' '), class: 'docks' }),
  );
  box.setAttribute(
    'aria-label',
    `Bikes over the last ${Math.max(1, Math.round(span / 3600))} hours, from ${points[0][1]} to ${points[points.length - 1][1]}`,
  );
  return box;
}

function nearest(from, test) {
  let best = null;
  for (const s of info) {
    if (s === from) continue;
    const c = counts(s.station_id);
    if (!c.open || !test(c)) continue;
    const d = metres(from, s);
    if (!best || d < best.d) best = { s, d, c };
  }
  return best;
}

function renderCards(list) {
  cardsEl.replaceChildren(
    ...list.map((s) => {
      const c = counts(s.station_id);
      const li = el('li', 'card');
      const h = el('h3', '', String(s.name));
      if (!c.open) h.append(el('small', 'warn', 'Closed'));
      const row = el('div', 'counts');
      for (const [n, label] of [
        [c.classic, 'bikes'],
        [c.ebikes, 'e-bikes'],
        [c.docks, 'docks'],
      ]) {
        const box = el('span', n === 0 ? 'zero' : '');
        box.append(el('strong', '', String(n)), ` ${n === 1 ? String(label).slice(0, -1) : label}`);
        row.append(box);
      }
      li.append(h, row, spark(history[`${infoFor}|${s.station_id}`] ?? []));
      const tips = [];
      if (c.bikes < 2) {
        const n = nearest(s, (x) => x.bikes >= 2);
        if (n) tips.push(`Bikes: ${n.s.name} (${Math.round(n.d / 10) * 10} m, ${n.c.bikes})`);
      }
      if (c.docks < 2) {
        const n = nearest(s, (x) => x.docks >= 2);
        if (n) tips.push(`Docks: ${n.s.name} (${Math.round(n.d / 10) * 10} m, ${n.c.docks})`);
      }
      for (const t of tips) li.append(el('p', 'tip', t));
      return li;
    }),
  );
}

function renderMap(list) {
  mapEl.replaceChildren();
  if (!list.length) return;
  const centre = {
    lat: list.reduce((a, s) => a + s.lat, 0) / list.length,
    lon: list.reduce((a, s) => a + s.lon, 0) / list.length,
  };
  const radius = RADIUS[String(dash.props.radius ?? '')] ?? 600;
  const k = Math.cos(centre.lat * (Math.PI / 180));
  const scale = 95 / radius;
  const near = info.filter((s) => metres(centre, s) <= radius * 1.05);
  for (const s of near) {
    const c = counts(s.station_id);
    const x = 100 + (s.lon - centre.lon) * 111320 * k * scale;
    const y = 100 - (s.lat - centre.lat) * 111320 * scale;
    const yours = list.includes(s);
    const r = Math.max(2.5, Math.min(7, Math.sqrt(Number(s.capacity) || 20) * 0.8));
    const dot = svg('circle', {
      cx: x.toFixed(1),
      cy: y.toFixed(1),
      r: (yours ? r + 1.5 : r).toFixed(1),
      class: `dot ${!c.open || c.bikes === 0 ? 'none' : c.bikes < 3 ? 'few' : 'many'}${yours ? ' mine' : ''}`,
    });
    const tip = svg('title', {});
    tip.textContent = `${s.name}: ${c.bikes} bikes, ${c.docks} docks`;
    dot.append(tip);
    mapEl.append(dot);
  }
  mapEl.setAttribute('aria-label', `${near.length} stations within ${radius} m of yours`);
}

function render() {
  const list = mine();
  renderMap(list);
  renderCards(list);
  updated.textContent = fetchedAt
    ? `Updated ${new Date(fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : '';
}

dash.refresh(600, load);
dash.onProps(load);
