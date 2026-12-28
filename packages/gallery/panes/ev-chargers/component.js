// The nearest EV charging locations to a place from Open Charge Map with the user's own API key:
// distance, top power, points, connector types and status. Refreshed every 30 minutes.
const API = 'https://api.openchargemap.io/v3/poi/';
const list = document.getElementById('list');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function num(v, fallback, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

/** "CCS (Type 2)" → "CCS", "Type 2 (Socket Only)" → "Type 2". */
function plug(title) {
  const t = String(title ?? '').trim();
  return t.replace(/\s*\(.*\)\s*$/, '') || t;
}

function summary(poi) {
  const conns = Array.isArray(poi?.Connections) ? poi.Connections : [];
  const kw = Math.max(0, ...conns.map((c) => Number(c?.PowerKW)).filter(Number.isFinite));
  const points =
    Number(poi?.NumberOfPoints) ||
    conns.reduce((s, c) => s + (Number(c?.Quantity) > 0 ? Number(c.Quantity) : 1), 0);
  const types = [...new Set(conns.map((c) => plug(c?.ConnectionType?.Title)).filter(Boolean))];
  return { kw, points, types };
}

async function load() {
  const lat = num(dash.props.latitude, 51.5074, -90, 90);
  const lon = num(dash.props.longitude, -0.1278, -180, 180);
  const radius = num(dash.props.distance, 3, 1, 50);
  document.getElementById('place').textContent =
    String(dash.props.place ?? '').trim() || 'EV chargers';
  document.getElementById('radius').textContent = `within ${radius} km`;
  const url =
    `${API}?output=json&latitude=${lat.toFixed(5)}&longitude=${lon.toFixed(5)}` +
    `&distance=${radius}&distanceunit=km&maxresults=10&verbose=false&client=dotpane`;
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
    const pois = (Array.isArray(json) ? json : [])
      .filter((p) => p?.AddressInfo)
      .sort((a, b) => Number(a.AddressInfo.Distance ?? 0) - Number(b.AddressInfo.Distance ?? 0));
    render(pois);
  } catch (err) {
    dash.log('ev chargers failed:', err?.code ?? String(err));
    list.replaceChildren(
      el(
        'li',
        'empty',
        err?.name === 'DashError'
          ? `Could not reach Open Charge Map (${err.code}).`
          : String(err?.message ?? 'Open Charge Map sent something unexpected.'),
      ),
    );
  }
}

function render(pois) {
  if (pois.length === 0) {
    list.replaceChildren(el('li', 'empty', 'No charging locations in this radius.'));
    return;
  }
  list.replaceChildren(
    ...pois.map((p) => {
      const a = p.AddressInfo;
      const s = summary(p);
      const li = el('li');
      const b = /** @type {HTMLButtonElement} */ (el('button'));
      b.type = 'button';
      b.title = 'Open on Open Charge Map';
      const status = p?.StatusType;
      const up = status?.IsOperational;
      const d = Number(a.Distance);
      const small = [
        Number.isFinite(d) ? `${d < 1 ? d.toFixed(2) : d.toFixed(1)} km` : '',
        s.points ? `${s.points} point${s.points === 1 ? '' : 's'}` : '',
        s.types.join(', '),
      ].filter(Boolean);
      b.append(
        el('span', 'name', String(a.Title ?? a.AddressLine1 ?? 'Charging location')),
        el('span', s.kw >= 50 ? 'kw fast' : 'kw', s.kw > 0 ? `${Math.round(s.kw)} kW` : '–'),
        el('span', 'small', small.join(' · ')),
        el(
          'span',
          up === true ? 'status up' : up === false ? 'status down' : 'status',
          up === true
            ? 'Working'
            : up === false
              ? String(status?.Title ?? 'Not working')
              : 'Unknown',
        ),
      );
      b.addEventListener('click', () => {
        if (Number.isInteger(p.ID))
          void dash.openLink(`https://openchargemap.org/site/poi/details/${p.ID}`);
      });
      li.append(b);
      return li;
    }),
  );
}

dash.refresh(1800, load);
dash.onProps(load);
