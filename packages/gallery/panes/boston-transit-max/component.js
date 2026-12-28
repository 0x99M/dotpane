// A board for several MBTA stops (V3 API, your free key): departures per stop every 3 minutes,
// active alerts every 15 minutes, and the vehicles on their way, with local countdowns.
const API = 'https://api-v3.mbta.com';
const board = document.getElementById('board');
const alertsEl = document.getElementById('alerts');
const vehiclesEl = document.getElementById('vehicles');
const note = document.getElementById('note');
const OCCUPANCY = {
  MANY_SEATS_AVAILABLE: 'Many seats free',
  FEW_SEATS_AVAILABLE: 'Few seats free',
  STANDING_ROOM_ONLY: 'Standing room only',
  CRUSHED_STANDING_ROOM_ONLY: 'Very crowded',
  FULL: 'Full',
  NOT_ACCEPTING_PASSENGERS: 'Not taking passengers',
};
const STATUS = {
  STOPPED_AT: 'Stopped',
  INCOMING_AT: 'Arriving at a stop',
  IN_TRANSIT_TO: 'Moving',
};

class Problem extends Error {}

const state = {
  departures: [],
  vehicles: [],
  alerts: /** @type {any[] | null} */ (null),
  alertsAt: 0,
  fetchedAt: 0,
  names: new Map(),
  tab: 'board',
  open: '',
};
let timer = 0;

function stops() {
  const raw = Array.isArray(dash.props.stops) ? dash.props.stops : [];
  const ids = raw.map((s) => String(s).trim()).filter((s) => /^[\w.:-]{1,64}$/.test(s));
  return [...new Set(ids)].slice(0, 5);
}

function perStop() {
  const n = Math.round(Number(dash.props.perStop));
  return Number.isFinite(n) ? Math.max(1, Math.min(10, n)) : 4;
}

function color(hex, fallback) {
  return /^[0-9a-f]{6}$/i.test(String(hex ?? '')) ? `#${hex}` : fallback;
}

async function get(path, params, cache) {
  const res = await dash.fetch(`${API}/${path}?${new URLSearchParams(params)}`, {
    headers: { 'x-api-key': '{{secrets.MBTA_KEY}}', accept: 'application/vnd.api+json' },
    cache,
  });
  if (res.status === 401 || res.status === 403)
    throw new Problem('The MBTA refused the key — check it in settings.');
  if (res.status === 429) throw new Problem('MBTA rate limit reached. Trying again soon.');
  if (!res.ok) throw new Problem(`The MBTA answered ${res.status}. Check the stop IDs.`);
  return /** @type {any} */ (await res.json());
}

function ago(time) {
  const s = Math.round((Date.now() - time) / 1000);
  if (s < 90) return `${Math.max(s, 1)} s ago`;
  return s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
}

function clock(time) {
  return new Date(time).toLocaleString('en-US', {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function parsePredictions(json, ids) {
  const included = new Map();
  for (const item of Array.isArray(json?.included) ? json.included : [])
    included.set(`${item?.type}:${item?.id}`, item);
  const attrs = (type, id) => included.get(`${type}:${id}`)?.attributes ?? {};
  const deps = [];
  const byVehicle = new Map();
  for (const p of Array.isArray(json?.data) ? json.data : []) {
    const a = p?.attributes ?? {};
    const rel = p?.relationships ?? {};
    const stopItem = included.get(`stop:${rel.stop?.data?.id}`);
    const parent = String(
      stopItem?.relationships?.parent_station?.data?.id ?? rel.stop?.data?.id ?? '',
    );
    const station = ids.includes(parent) ? parent : String(rel.stop?.data?.id ?? '');
    const stopName = String(stopItem?.attributes?.name ?? '');
    if (stopName && !state.names.has(station)) state.names.set(station, stopName);
    const route = attrs('route', rel.route?.data?.id);
    const time = Date.parse(a.departure_time ?? '');
    if (!Number.isFinite(time)) continue;
    if (a.schedule_relationship === 'CANCELLED' || a.schedule_relationship === 'SKIPPED') continue;
    const dep = {
      station,
      time,
      status: typeof a.status === 'string' ? a.status : '',
      routeId: String(rel.route?.data?.id ?? ''),
      routeName: String(route.short_name || route.long_name || rel.route?.data?.id || 'Route'),
      bus: route.type === 3,
      bg: color(route.color, '#1a1c1f'),
      fg: color(route.text_color, '#ffffff'),
      headsign: String(attrs('trip', rel.trip?.data?.id).headsign ?? '').trim() || 'Departing',
      platform: String(stopItem?.attributes?.platform_name ?? ''),
      stopName,
    };
    deps.push(dep);
    const vid = rel.vehicle?.data?.id;
    const v = vid ? attrs('vehicle', vid) : null;
    if (v && (!byVehicle.has(vid) || byVehicle.get(vid).dep.time > time))
      byVehicle.set(vid, { id: String(vid), v, dep });
  }
  state.departures = deps.sort((a, b) => a.time - b.time);
  state.vehicles = [...byVehicle.values()].sort((a, b) => a.dep.time - b.dep.time);
}

async function load() {
  const ids = stops();
  if (ids.length === 0) {
    note.textContent = 'Add MBTA stop or station IDs in settings.';
    return;
  }
  try {
    const json = await get(
      'predictions',
      {
        'filter[stop]': ids.join(','),
        include: 'route,trip,stop,vehicle',
        sort: 'departure_time',
        'page[limit]': '150',
        'fields[prediction]':
          'arrival_time,departure_time,direction_id,status,schedule_relationship',
        'fields[route]': 'short_name,long_name,color,text_color,type',
        'fields[trip]': 'headsign',
        'fields[stop]': 'name,platform_name',
        'fields[vehicle]':
          'label,current_status,latitude,longitude,speed,bearing,updated_at,occupancy_status',
      },
      60,
    );
    parsePredictions(json, ids);
    state.fetchedAt = Date.now();
    note.textContent = '';
    if (Date.now() - state.alertsAt > 14 * 60000) {
      const alerts = await get(
        'alerts',
        {
          'filter[stop]': ids.join(','),
          'filter[datetime]': 'NOW',
          'fields[alert]':
            'header,description,effect,severity,lifecycle,active_period,service_effect,timeframe,updated_at',
        },
        600,
      );
      state.alerts = (Array.isArray(alerts?.data) ? alerts.data : [])
        .map((x) => ({ id: String(x?.id ?? ''), ...(x?.attributes ?? {}) }))
        .sort((a, b) => Number(b.severity ?? 0) - Number(a.severity ?? 0));
      state.alertsAt = Date.now();
    }
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('MBTA call failed:', err?.code ?? err);
      note.textContent = 'Could not reach the MBTA.';
    }
  }
  render();
}

function routeChip(dep) {
  const chip = document.createElement('span');
  chip.className = 'route';
  chip.textContent = dep.bus ? dep.routeName : dep.routeName.replace(/ Line$/, '');
  chip.style.background = dep.bg;
  chip.style.color = dep.fg;
  return chip;
}

function minutesText(time) {
  const m = Math.floor((time - Date.now()) / 60000);
  return m <= 0 ? 'Now' : `${m} min`;
}

function renderBoard() {
  const ids = stops();
  const live = state.departures.filter((d) => d.time > Date.now() - 30000);
  board.replaceChildren(
    ...ids.map((id) => {
      const section = document.createElement('section');
      section.className = 'stop';
      const h = document.createElement('h3');
      h.textContent = state.names.get(id) ?? id;
      const ul = document.createElement('ul');
      // One row per route and destination, so a busy line doesn't push the others out.
      const seen = new Map();
      for (const d of live.filter((x) => x.station === id)) {
        const key = `${d.routeId}|${d.headsign}`;
        if (!seen.has(key)) seen.set(key, []);
        seen.get(key).push(d);
      }
      for (const list of [...seen.values()].slice(0, perStop())) {
        const d = list[0];
        const li = document.createElement('li');
        li.className = 'dep';
        const dest = document.createElement('span');
        dest.className = 'dest';
        dest.textContent = d.headsign;
        const later = list
          .slice(1, 3)
          .map((x) => minutesText(x.time))
          .join(', ');
        if (later) {
          const small = document.createElement('small');
          small.textContent = `then ${later}`;
          dest.append(small);
        }
        const mins = document.createElement('span');
        mins.className = 'mins';
        mins.textContent = d.status || minutesText(d.time);
        if (!d.status && minutesText(d.time) === 'Now') mins.classList.add('now');
        li.append(routeChip(d), dest, mins);
        ul.append(li);
      }
      if (ul.children.length === 0) {
        const p = document.createElement('p');
        p.className = 'empty';
        p.textContent = state.fetchedAt ? 'No departures predicted.' : '…';
        section.append(h, p);
      } else section.append(h, ul);
      return section;
    }),
  );
}

function effectName(effect) {
  const text = String(effect ?? 'Notice')
    .replaceAll('_', ' ')
    .toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function period(a) {
  const now = Date.now();
  const periods = Array.isArray(a.active_period) ? a.active_period : [];
  const current =
    periods.find((p) => Date.parse(p?.start) <= now && (!p?.end || Date.parse(p.end) > now)) ??
    periods[0];
  if (!current) return '';
  const end = Date.parse(current.end ?? '');
  return Number.isFinite(end) ? `Until ${clock(end)}` : 'Until further notice';
}

function renderAlerts() {
  const list = state.alerts ?? [];
  document.getElementById('alert-count').textContent = state.alerts ? String(list.length) : '';
  if (state.alerts !== null && list.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No active alerts at these stops.';
    alertsEl.replaceChildren(li);
    return;
  }
  alertsEl.replaceChildren(
    ...list.map((a) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'alert';
      b.setAttribute('aria-expanded', String(state.open === a.id));
      const chip = document.createElement('span');
      chip.className = Number(a.severity) >= 7 ? 'effect high' : 'effect';
      chip.textContent = effectName(a.effect);
      const head = document.createElement('span');
      head.textContent = String(a.service_effect || a.header || 'Service alert');
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = [period(a), a.lifecycle === 'NEW' ? 'New' : '']
        .filter(Boolean)
        .join(' · ');
      b.append(chip, head, when);
      if (state.open === a.id) {
        const text = document.createElement('p');
        text.className = 'text';
        text.textContent = [a.header, a.description]
          .filter((x) => typeof x === 'string' && x)
          .join('\n\n');
        b.append(text);
      }
      b.addEventListener('click', () => {
        state.open = state.open === a.id ? '' : a.id;
        renderAlerts();
      });
      li.append(b);
      return li;
    }),
  );
}

function renderVehicles() {
  const live = state.vehicles.filter((x) => x.dep.time > Date.now() - 30000);
  document.getElementById('vehicle-count').textContent = state.fetchedAt ? String(live.length) : '';
  if (live.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = state.fetchedAt ? 'No vehicles on their way right now.' : '…';
    vehiclesEl.replaceChildren(li);
    return;
  }
  vehiclesEl.replaceChildren(
    ...live.slice(0, 40).map(({ v, dep }) => {
      const li = document.createElement('li');
      li.className = 'vehicle';
      const name = document.createElement('span');
      name.className = 'dest';
      name.textContent = `${v.label ? `#${v.label} ` : ''}to ${dep.headsign}`;
      const mins = document.createElement('span');
      mins.className = 'mins';
      mins.textContent = `${dep.stopName || state.names.get(dep.station) || dep.station} ${minutesText(dep.time).toLowerCase()}`;
      const meta = document.createElement('span');
      meta.className = 'meta';
      const parts = [STATUS[v.current_status] ?? ''];
      const lat = Number(v.latitude);
      const lon = Number(v.longitude);
      if (v.latitude != null && Number.isFinite(lat) && Number.isFinite(lon))
        parts.push(`${lat.toFixed(4)}, ${lon.toFixed(4)}`);
      const speed = Number(v.speed);
      if (v.speed != null && Number.isFinite(speed)) parts.push(`${Math.round(speed * 2.237)} mph`);
      if (OCCUPANCY[v.occupancy_status]) parts.push(OCCUPANCY[v.occupancy_status]);
      const seen = Date.parse(v.updated_at ?? '');
      if (Number.isFinite(seen)) parts.push(`seen ${ago(seen)}`);
      meta.textContent = parts.filter(Boolean).join(' · ');
      li.append(routeChip(dep), name, mins, meta);
      return li;
    }),
  );
}

function render() {
  clearTimeout(timer);
  for (const tab of document.querySelectorAll('[data-tab]'))
    tab.setAttribute('aria-selected', String(tab.getAttribute('data-tab') === state.tab));
  board.hidden = state.tab !== 'board';
  alertsEl.hidden = state.tab !== 'alerts';
  vehiclesEl.hidden = state.tab !== 'vehicles';
  renderBoard();
  renderAlerts();
  renderVehicles();
  document.getElementById('updated').textContent = state.fetchedAt
    ? `Live · ${new Date(state.fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : '';
  timer = setTimeout(render, 15000);
}

for (const tab of document.querySelectorAll('[data-tab]'))
  tab.addEventListener('click', () => {
    state.tab = tab.getAttribute('data-tab') ?? 'board';
    render();
    dash.storage
      .set('tab', state.tab)
      .catch((err) => dash.log('could not save tab:', err?.code ?? err));
  });

async function start() {
  try {
    const saved = await dash.storage.get('tab');
    if (saved === 'board' || saved === 'alerts' || saved === 'vehicles') state.tab = saved;
  } catch (err) {
    dash.log('could not read tab:', err?.code ?? err);
  }
  render();
  dash.refresh(180, load);
}

dash.onProps(() => {
  state.alertsAt = 0;
  state.names.clear();
  void load();
});
void start();
