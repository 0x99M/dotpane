// Departures from a Swedish public transport stop from Trafiklab's realtime API (your free key):
// line, destination, platform and real-time minutes; asks every 2 minutes, counts down locally.
const rowsEl = document.getElementById('rows');
const note = document.getElementById('note');
const updated = document.getElementById('updated');
const title = document.getElementById('title');

const API = 'https://realtime-api.trafiklab.se/v1';
const MODE_COLOR = {
  TRAIN: '#1a1c1f',
  METRO: '#0089ca',
  TRAM: '#3f5800',
  BUS: '#a3261b',
  FERRY: '#00788a',
};

class Problem extends Error {}

let departures = [];
let areaFor = '';
let area = '';
let fetchedAt = 0;
let timer = 0;

/** Trafiklab times are Swedish wall-clock times without a zone; only differences are used. */
function wall(s) {
  return Date.parse(`${String(s ?? '').slice(0, 19)}Z`);
}

async function get(path) {
  const sep = path.includes('?') ? '&' : '?';
  const res = await dash.fetch(`${API}${path}${sep}key={{secrets.TRAFIKLAB_KEY}}`, { cache: 60 });
  if (res.status === 401 || res.status === 403)
    throw new Problem('Trafiklab refused the key — check it in settings.');
  if (res.status === 429) throw new Problem('Trafiklab rate limit reached. Trying again soon.');
  if (res.status === 404)
    throw new Problem('Trafiklab does not know this stop. Check the stop ID.');
  if (!res.ok) throw new Problem(`Trafiklab answered ${res.status}.`);
  /** @type {any} */
  const json = await res.json();
  return json;
}

async function resolve() {
  const wanted = String(dash.props.stop ?? '').trim();
  if (/^\d{5,12}$/.test(wanted)) return wanted;
  if (wanted === areaFor && area) return area;
  const json = await get(`/stops/name/${encodeURIComponent(wanted)}`);
  const group = Array.isArray(json?.stop_groups) ? json.stop_groups[0] : null;
  if (!group?.id) throw new Problem(`No stop called “${wanted}” was found.`);
  areaFor = wanted;
  return String(group.id);
}

async function load() {
  if (!String(dash.props.stop ?? '').trim()) {
    note.textContent = 'Enter a stop name or ID in settings.';
    return;
  }
  try {
    area = await resolve();
    const json = await get(`/departures/${area}`);
    const now = Date.now();
    const base = wall(json?.timestamp);
    const stops = Array.isArray(json?.stops) ? json.stops : [];
    title.textContent = String(stops[0]?.name ?? `Stop ${area}`);
    departures = (Array.isArray(json?.departures) ? json.departures : [])
      .map((d) => {
        const diff = wall(d?.realtime ?? d?.scheduled) - base;
        const route = d?.route ?? {};
        const mode = String(route.transport_mode ?? '');
        return {
          at: now + diff,
          live: d?.is_realtime === true,
          late: Math.round((Number(d?.delay) || 0) / 60),
          cancelled: d?.canceled === true,
          line: String(route.designation ?? route.name ?? '·'),
          color: MODE_COLOR[mode] ?? '#1a1c1f',
          dest: String(route.direction ?? route.destination?.name ?? 'Departure'),
          platform: String(
            d?.realtime_platform?.designation ?? d?.scheduled_platform?.designation ?? '',
          ),
          alert: String((Array.isArray(d?.alerts) ? d.alerts : [])[0]?.title ?? ''),
        };
      })
      .filter((d) => Number.isFinite(d.at))
      .sort((a, b) => a.at - b.at);
    fetchedAt = now;
    note.textContent = '';
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('Trafiklab call failed:', err?.code ?? err);
      note.textContent = 'Could not reach Trafiklab.';
    }
  }
  render();
}

function render() {
  clearTimeout(timer);
  const live = departures.filter((d) => d.at > Date.now() - 30000).slice(0, 14);
  rowsEl.replaceChildren(
    ...live.map((d) => {
      const li = document.createElement('li');
      if (d.cancelled) li.className = 'cancelled';
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = d.line;
      badge.style.background = d.color;
      const where = document.createElement('span');
      where.className = 'where';
      const small = document.createElement('small');
      const bits = [];
      if (d.cancelled) bits.push('Cancelled');
      else if (d.live && d.late > 0) bits.push(`${d.late} min late`);
      if (d.platform) bits.push(`platform ${d.platform}`);
      if (d.alert) bits.push(d.alert);
      small.textContent = bits.join(' · ');
      if (d.cancelled || d.late > 0 || d.alert) small.className = 'warn';
      where.append(d.dest, small);
      const times = document.createElement('span');
      times.className = 'times';
      const b = document.createElement('b');
      const m = Math.floor((d.at - Date.now()) / 60000);
      b.textContent = m <= 0 ? 'Now' : `${m} min`;
      if (m <= 0) b.className = 'now';
      times.append(b);
      li.append(badge, where, times);
      return li;
    }),
  );
  if (!live.length && fetchedAt && !note.textContent)
    note.textContent = 'No departures in the next hour.';
  updated.textContent = fetchedAt
    ? `Live · ${new Date(fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : '';
  timer = setTimeout(render, 15000);
}

dash.refresh(120, load);
dash.onProps(load);
