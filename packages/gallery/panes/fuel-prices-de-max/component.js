// Every petrol station near a place in Germany with E5, E10 and diesel side by side, from
// Tankerkönig's list.php (MTS-K, CC BY 4.0) and the user's key, plus a week of the lowest price
// that this pane records in its own storage while it is open.
const API = 'https://creativecommons.tankerkoenig.de/json/list.php';
const SVG = 'http://www.w3.org/2000/svg';
const FUELS = [
  ['e5', 'Super E5'],
  ['e10', 'Super E10'],
  ['diesel', 'Diesel'],
];
const WEEK = 7 * 86400000;
const $ = (id) => document.getElementById(id);

/** @type {any[]} */
let stations = [];
/** @type {{ where: string, points: any[][] }} */
let history = { where: '', points: [] };
let fuel = 'e10';
let openOnly = true;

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

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function num(v, fallback, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function priceNode(p) {
  const span = el('span');
  if (!Number.isFinite(p) || p <= 0) {
    span.textContent = '–';
    return span;
  }
  const text = p.toFixed(3).replace('.', ',');
  span.append(text.slice(0, -1), el('sup', '', text.slice(-1)));
  return span;
}

const title = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase());

function where() {
  const lat = num(dash.props.latitude, 52.521, 47, 55.1);
  const lng = num(dash.props.longitude, 13.438, 5.8, 15.1);
  const rad = num(dash.props.radius, 5, 1, 25);
  return { lat, lng, rad, key: `${lat.toFixed(4)},${lng.toFixed(4)},${rad}` };
}

/** Tankerkönig sends `false` for a fuel a station does not sell. */
function price(v) {
  const n = typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : NaN;
}

async function readHistory(key) {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('history');
    if (saved && saved.where === key && Array.isArray(saved.points))
      history = {
        where: key,
        points: saved.points.filter(
          (p) => Array.isArray(p) && p.length === 4 && Number.isFinite(Date.parse(String(p[0]))),
        ),
      };
    else history = { where: key, points: [] };
  } catch (err) {
    dash.log('could not read history:', err?.code ?? err);
    history = { where: key, points: [] };
  }
}

async function record(key) {
  const open = stations.filter((s) => s.open);
  const lows = FUELS.map(([k]) => {
    const list = open.map((s) => s[k]).filter(Number.isFinite);
    return list.length ? Math.min(...list) : null;
  });
  if (lows.every((v) => v === null)) return;
  const last = history.points[history.points.length - 1];
  if (last && Date.now() - Date.parse(String(last[0])) < 600000) return;
  history.points = [...history.points, [new Date().toISOString(), ...lows]].filter(
    (p) => Date.parse(String(p[0])) > Date.now() - WEEK,
  );
  try {
    await dash.storage.set('history', { where: key, points: history.points });
  } catch (err) {
    dash.log('could not save history:', err?.code ?? err);
  }
}

async function load() {
  const w = where();
  $('place').textContent = String(dash.props.place ?? '').trim() || 'Fuel price board';
  if (history.where !== w.key) await readHistory(w.key);
  const url = `${API}?lat=${w.lat.toFixed(4)}&lng=${w.lng.toFixed(4)}&rad=${w.rad}&sort=dist&type=all&apikey={{secrets.TANKERKOENIG_API_KEY}}`;
  try {
    const res = await dash.fetch(url, { cache: 600 });
    if (!res.ok) throw new Error(`Tankerkönig answered ${res.status}.`);
    /** @type {any} */
    const json = await res.json();
    if (json?.ok !== true) {
      const said = String(json?.message ?? '').slice(0, 140);
      throw new Error(`Tankerkönig says: ${said || 'the request failed'} — check the API key.`);
    }
    stations = (Array.isArray(json.stations) ? json.stations : []).map((s) => ({
      name: String(s?.brand || s?.name || 'Station'),
      street: [title(s?.street), s?.houseNumber].filter(Boolean).join(' ').trim(),
      dist: Number(s?.dist),
      open: s?.isOpen === true,
      e5: price(s?.e5),
      e10: price(s?.e10),
      diesel: price(s?.diesel),
    }));
    say(stations.length ? '' : 'No stations in this radius. Try a larger one.');
    await record(w.key);
  } catch (err) {
    dash.log('fuel board failed:', err?.code ?? String(err));
    say(
      err?.name === 'DashError'
        ? `Could not reach Tankerkönig (${err.code}).`
        : String(err?.message ?? 'Tankerkönig sent something unexpected.'),
    );
  }
  render();
}

function drawTiles() {
  const open = stations.filter((s) => s.open);
  $('tiles').replaceChildren(
    ...FUELS.map(([k, name]) => {
      const best = open
        .filter((s) => Number.isFinite(s[k]))
        .sort((a, b) => a[k] - b[k] || a.dist - b.dist)[0];
      const tile = el('div', k === fuel ? 'tile on' : 'tile');
      const value = el('div', 'value');
      value.append(priceNode(best?.[k] ?? NaN), best ? ' €' : '');
      tile.append(
        el('div', 'label', name),
        value,
        el(
          'div',
          'who',
          best
            ? `${best.name}${Number.isFinite(best.dist) ? ` · ${best.dist} km` : ''}`
            : 'No open station',
        ),
      );
      return tile;
    }),
  );
}

function drawHistory() {
  const chart = $('chart');
  chart.replaceChildren();
  const i = FUELS.findIndex(([k]) => k === fuel) + 1;
  const pts = history.points
    .map((p) => ({ t: Date.parse(String(p[0])), v: Number(p[i]) }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v) && p.v > 0)
    .sort((a, b) => a.t - b.t);
  const name = FUELS[i - 1][1];
  $('histTitle').textContent = `Lowest open ${name} price nearby`;
  if (pts.length < 2) {
    $('hi').textContent = '';
    $('lo').textContent = '';
    $('histNote').textContent =
      'The chart fills in as the pane records prices, every 15 minutes while it is open.';
    chart.setAttribute('aria-label', 'No recorded prices yet');
    return;
  }
  const t0 = pts[0].t;
  const t1 = pts[pts.length - 1].t;
  const lo = Math.min(...pts.map((p) => p.v));
  const hi = Math.max(...pts.map((p) => p.v));
  const pad = Math.max(0.005, (hi - lo) * 0.1);
  const x = (t) => ((t - t0) / Math.max(1, t1 - t0)) * 400;
  const y = (v) => 116 - ((v - (lo - pad)) / (hi - lo + 2 * pad)) * 112;
  for (let d = Math.ceil(t0 / 86400000) * 86400000; d < t1; d += 86400000)
    chart.append(svg('line', { class: 'day', x1: x(d), x2: x(d), y1: 0, y2: 120 }));
  // Steps, as the price holds until the next reading.
  const line = pts.flatMap((p, k) =>
    k === 0
      ? [[x(p.t), y(p.v)]]
      : [
          [x(p.t), y(pts[k - 1].v)],
          [x(p.t), y(p.v)],
        ],
  );
  chart.append(
    svg('polyline', {
      class: 'line',
      points: line.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' '),
    }),
  );
  $('hi').textContent = `${hi.toFixed(3).replace('.', ',')} €`;
  $('lo').textContent = `${lo.toFixed(3).replace('.', ',')} €`;
  const lowest = pts.reduce((a, b) => (b.v < a.v ? b : a));
  $('histNote').textContent = `Lowest seen ${new Date(lowest.t).toLocaleString('en-GB', {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })} · ${pts.length} readings since ${new Date(t0).toLocaleDateString('en-GB')}`;
  chart.setAttribute(
    'aria-label',
    `Lowest nearby ${name} price from ${lo.toFixed(3)} to ${hi.toFixed(3)} euros`,
  );
}

function drawTable() {
  const list = stations
    .filter((s) => !openOnly || s.open)
    .sort((a, b) => {
      const pa = a.open && Number.isFinite(a[fuel]) ? a[fuel] : Infinity;
      const pb = b.open && Number.isFinite(b[fuel]) ? b[fuel] : Infinity;
      return pa - pb || a.dist - b.dist;
    });
  const cheapest = Object.fromEntries(
    FUELS.map(([k]) => [
      k,
      Math.min(
        ...stations
          .filter((s) => s.open)
          .map((s) => s[k])
          .filter(Number.isFinite),
      ),
    ]),
  );
  if (list.length === 0) {
    const tr = el('tr');
    const td = el('td', '', stations.length ? 'No open stations right now.' : '–');
    td.setAttribute('colspan', '5');
    tr.append(td);
    $('rows').replaceChildren(tr);
    return;
  }
  $('rows').replaceChildren(
    ...list.map((s) => {
      const tr = el('tr', s.open ? '' : 'closed');
      const name = el('td', '', s.street ? `${s.name} · ${s.street}` : s.name);
      name.title = s.open ? name.textContent : `${name.textContent} (closed)`;
      tr.append(name);
      for (const [k] of FUELS) {
        const cls = [k === fuel ? 'sorted' : '', s.open && s[k] === cheapest[k] ? 'cheapest' : '']
          .filter(Boolean)
          .join(' ');
        const td = el('td', cls);
        td.append(priceNode(s[k]));
        tr.append(td);
      }
      tr.append(el('td', '', Number.isFinite(s.dist) ? String(s.dist) : '–'));
      return tr;
    }),
  );
}

function render() {
  for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('[data-fuel]')
  ))
    b.setAttribute('aria-pressed', String(b.dataset.fuel === fuel));
  $('openOnly').setAttribute('aria-pressed', String(openOnly));
  drawTiles();
  drawHistory();
  drawTable();
}

for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('[data-fuel]')
))
  b.addEventListener('click', () => {
    fuel = b.dataset.fuel ?? 'e10';
    render();
  });
$('openOnly').addEventListener('click', () => {
  openOnly = !openOnly;
  render();
});

dash.refresh(900, load);
dash.onProps(load);
