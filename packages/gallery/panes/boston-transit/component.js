// Lists the next departures from an MBTA stop (V3 API, your free key), grouped by route and
// destination; asks every 2 minutes and counts the minutes down locally in between.
const rowsEl = document.getElementById('rows');
const note = document.getElementById('note');
const updated = document.getElementById('updated');

class Problem extends Error {}

let departures = [];
let fetchedAt = 0;
let timer = 0;

function stopId() {
  const id = String(dash.props.stop ?? '').trim();
  return /^[\w.:-]{1,64}$/.test(id) ? id : '';
}

function routeFilter() {
  const id = String(dash.props.route ?? '').trim();
  return /^[\w.:-]{1,64}$/.test(id) ? id : '';
}

function color(hex, fallback) {
  return /^[0-9a-f]{6}$/i.test(String(hex ?? '')) ? `#${hex}` : fallback;
}

async function load() {
  const stop = stopId();
  if (!stop) {
    note.textContent = 'Enter an MBTA stop or station ID in settings.';
    return;
  }
  const q = new URLSearchParams({
    'filter[stop]': stop,
    include: 'route,trip,stop',
    sort: 'departure_time',
    'page[limit]': '60',
    'fields[prediction]': 'arrival_time,departure_time,direction_id,status,schedule_relationship',
    'fields[route]': 'short_name,long_name,color,text_color,type',
    'fields[trip]': 'headsign',
    'fields[stop]': 'name,platform_name',
  });
  const route = routeFilter();
  if (route) q.set('filter[route]', route);
  try {
    const res = await dash.fetch(`https://api-v3.mbta.com/predictions?${q}`, {
      headers: { 'x-api-key': '{{secrets.MBTA_KEY}}', accept: 'application/vnd.api+json' },
      cache: 60,
    });
    if (res.status === 401 || res.status === 403)
      throw new Problem('The MBTA refused the key — check it in settings.');
    if (res.status === 429) throw new Problem('MBTA rate limit reached. Trying again soon.');
    if (!res.ok) throw new Problem(`The MBTA answered ${res.status}. Check the stop ID.`);
    /** @type {any} */
    const json = await res.json();
    parse(json);
    fetchedAt = Date.now();
    note.textContent = '';
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('MBTA call failed:', err?.code ?? err);
      note.textContent = 'Could not reach the MBTA.';
    }
  }
  render();
}

function parse(json) {
  const included = new Map();
  for (const item of Array.isArray(json?.included) ? json.included : [])
    included.set(`${item?.type}:${item?.id}`, item?.attributes ?? {});
  const data = Array.isArray(json?.data) ? json.data : [];
  let stopName = '';
  departures = data
    .map((p) => {
      const a = p?.attributes ?? {};
      const rel = p?.relationships ?? {};
      const route = included.get(`route:${rel.route?.data?.id}`) ?? {};
      const trip = included.get(`trip:${rel.trip?.data?.id}`) ?? {};
      const stop = included.get(`stop:${rel.stop?.data?.id}`) ?? {};
      if (!stopName && stop.name) stopName = String(stop.name);
      return {
        // A prediction with no departure time is the end of the line: nobody can board.
        time: Date.parse(a.departure_time ?? ''),
        status: typeof a.status === 'string' ? a.status : '',
        skipped: a.schedule_relationship === 'CANCELLED' || a.schedule_relationship === 'SKIPPED',
        routeId: String(rel.route?.data?.id ?? ''),
        routeName: String(route.short_name || route.long_name || rel.route?.data?.id || 'Route'),
        bus: route.type === 3,
        bg: color(route.color, '#1a1c1f'),
        fg: color(route.text_color, '#ffffff'),
        headsign: String(trip.headsign ?? '').trim() || 'Departing',
        platform: String(stop.platform_name ?? ''),
      };
    })
    .filter((d) => Number.isFinite(d.time) && !d.skipped);
  document.getElementById('stop').textContent = stopName || stopId();
}

function minutes(time) {
  return Math.floor((time - Date.now()) / 60000);
}

function render() {
  clearTimeout(timer);
  const live = departures.filter((d) => d.time > Date.now() - 30000);
  const groups = new Map();
  for (const d of live.sort((a, b) => a.time - b.time)) {
    const key = `${d.routeId}|${d.headsign}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(d);
  }
  rowsEl.replaceChildren(
    ...[...groups.values()].slice(0, 12).map((list) => {
      const first = list[0];
      const li = document.createElement('li');
      li.innerHTML =
        '<span class="route"></span><span class="where"><span class="dest"></span><small></small></span><span class="times"></span>';
      const route = /** @type {HTMLElement} */ (li.querySelector('.route'));
      route.textContent = first.bus ? first.routeName : first.routeName.replace(/ Line$/, '');
      route.style.background = first.bg;
      route.style.color = first.fg;
      li.querySelector('.dest').textContent = first.headsign;
      li.querySelector('small').textContent =
        first.status || (first.platform !== first.headsign ? first.platform : '');
      const times = li.querySelector('.times');
      list.slice(0, 3).forEach((d, i) => {
        const m = minutes(d.time);
        const el = document.createElement(i === 0 ? 'b' : 'span');
        el.textContent = m <= 0 ? 'Now' : `${m} min`;
        if (i === 0 && m <= 0) el.className = 'now';
        if (i > 0) times.append(' · ');
        times.append(el);
      });
      return li;
    }),
  );
  if (live.length === 0 && fetchedAt && !note.textContent)
    note.textContent = 'No departures predicted right now.';
  updated.textContent = fetchedAt
    ? `Live · ${new Date(fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : '';
  timer = setTimeout(render, 15000);
}

dash.refresh(120, load);
dash.onProps(load);
