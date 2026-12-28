// Next departures from a Finnish public transport stop via the Digitransit routing API (your
// free key): line, destination and real-time minutes; asks every 2 minutes, counts down locally.
const rowsEl = document.getElementById('rows');
const note = document.getElementById('note');
const updated = document.getElementById('updated');
const title = document.getElementById('title');

const ROUTERS = {
  'HSL (Helsinki region)': 'hsl',
  'Waltti (other cities)': 'waltti',
  'Finland (all)': 'finland',
};
const MODE_COLOR = {
  BUS: '#007ac9',
  TRAM: '#00985f',
  RAIL: '#8c4799',
  SUBWAY: '#ff6319',
  FERRY: '#00b9e4',
};
const QUERY = `query ($id: String!) {
  stop(id: $id) {
    name
    code
    platformCode
    stoptimesWithoutPatterns(numberOfDepartures: 20, omitNonPickups: true) {
      scheduledDeparture
      realtimeDeparture
      departureDelay
      realtime
      realtimeState
      serviceDay
      headsign
      trip { route { shortName mode color textColor } }
    }
  }
}`;

class Problem extends Error {}

let departures = [];
let fetchedAt = 0;
let timer = 0;

async function load() {
  const id = String(dash.props.stop ?? '').trim();
  if (!/^[A-Za-z]+:[\w.-]+$/.test(id)) {
    note.textContent = 'Enter a stop ID such as HSL:1040129 in settings.';
    return;
  }
  const router = ROUTERS[String(dash.props.region ?? '')] ?? 'hsl';
  try {
    const res = await dash.fetch(`https://api.digitransit.fi/routing/v2/${router}/gtfs/v1`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'digitransit-subscription-key': '{{secrets.DIGITRANSIT_KEY}}',
      },
      body: JSON.stringify({ query: QUERY, variables: { id } }),
    });
    if (res.status === 401 || res.status === 403)
      throw new Problem('Digitransit refused the key — check it in settings.');
    if (res.status === 429) throw new Problem('Digitransit rate limit reached. Trying again soon.');
    if (!res.ok) throw new Problem(`Digitransit answered ${res.status}.`);
    /** @type {any} */
    const json = await res.json();
    if (Array.isArray(json?.errors) && json.errors.length)
      throw new Problem(`Digitransit: ${String(json.errors[0]?.message ?? 'query failed')}`);
    const stop = json?.data?.stop;
    if (!stop)
      throw new Problem(`No stop ${id} in the ${router.toUpperCase()} data — check the region.`);
    title.textContent = [stop.name, stop.code].filter(Boolean).join(' · ') || id;
    departures = (Array.isArray(stop.stoptimesWithoutPatterns) ? stop.stoptimesWithoutPatterns : [])
      .map((s) => {
        const route = s?.trip?.route ?? {};
        const day = Number(s?.serviceDay);
        const secs = Number(s?.realtimeDeparture ?? s?.scheduledDeparture);
        return {
          at: (day + secs) * 1000,
          live: s?.realtime === true,
          cancelled: s?.realtimeState === 'CANCELED',
          late: Math.round((Number(s?.departureDelay) || 0) / 60),
          line: String(route.shortName ?? '·'),
          bg: /^[0-9a-f]{6}$/i.test(String(route.color ?? ''))
            ? `#${route.color}`
            : (MODE_COLOR[route.mode] ?? '#1a1c1f'),
          fg: /^[0-9a-f]{6}$/i.test(String(route.textColor ?? '')) ? `#${route.textColor}` : '#fff',
          dest: String(s?.headsign ?? '').trim() || 'Departure',
        };
      })
      .filter((d) => Number.isFinite(d.at));
    fetchedAt = Date.now();
    note.textContent = '';
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('Digitransit call failed:', err?.code ?? err);
      note.textContent = 'Could not reach Digitransit.';
    }
  }
  render();
}

function hhmm(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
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
      badge.style.background = d.bg;
      badge.style.color = d.fg;
      const where = document.createElement('span');
      where.className = 'where';
      const small = document.createElement('small');
      small.textContent = d.cancelled
        ? 'Cancelled'
        : `${hhmm(d.at)}${d.live ? (d.late > 0 ? ` · ${d.late} min late` : ' · live') : ' · timetable'}`;
      if (d.cancelled || d.late > 0) small.className = 'warn';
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
  if (!live.length && fetchedAt && !note.textContent) note.textContent = 'No departures coming up.';
  updated.textContent = fetchedAt ? `Live · ${hhmm(fetchedAt)}` : '';
  timer = setTimeout(render, 15000);
}

dash.refresh(120, load);
dash.onProps(load);
