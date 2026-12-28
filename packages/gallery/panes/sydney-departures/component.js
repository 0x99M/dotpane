// Departures from a Sydney / NSW stop from the Transport for NSW Trip Planner API (your free
// key): line, destination, platform and real-time minutes; asks every 2 minutes, counts down.
const rowsEl = document.getElementById('rows');
const note = document.getElementById('note');
const updated = document.getElementById('updated');
const title = document.getElementById('title');

const PRODUCTS = {
  1: ['Train', '#f6891f'],
  2: ['Metro', '#168388'],
  4: ['Light rail', '#be1622'],
  5: ['Bus', '#00b5ef'],
  7: ['Coach', '#732a82'],
  9: ['Ferry', '#5ab031'],
  11: ['School bus', '#00b5ef'],
};
const ONLY = { Trains: 1, Metro: 2, 'Light rail': 4, Buses: 5, Ferries: 9 };

class Problem extends Error {}

let departures = [];
let fetchedAt = 0;
let timer = 0;

async function load() {
  const stop = String(dash.props.stop ?? '').trim();
  if (!/^\w{3,20}$/.test(stop)) {
    note.textContent = 'Enter a TfNSW stop ID (such as 200060 for Central) in settings.';
    return;
  }
  const q = new URLSearchParams({
    outputFormat: 'rapidJSON',
    coordOutputFormat: 'EPSG:4326',
    mode: 'direct',
    type_dm: 'stop',
    name_dm: stop,
    depArrMacro: 'dep',
    departureMonitorMacro: 'true',
    TfNSWDM: 'true',
    version: '10.2.1.42',
  });
  try {
    const res = await dash.fetch(`https://api.transport.nsw.gov.au/v1/tp/departure_mon?${q}`, {
      headers: { Authorization: 'apikey {{secrets.TFNSW_KEY}}' },
      cache: 60,
    });
    if (res.status === 401 || res.status === 403)
      throw new Problem('Transport for NSW refused the key — check it in settings.');
    if (res.status === 429)
      throw new Problem('Transport for NSW rate limit reached. Trying again soon.');
    if (!res.ok) throw new Problem(`Transport for NSW answered ${res.status}.`);
    /** @type {any} */
    const json = await res.json();
    const loc = (Array.isArray(json?.locations) ? json.locations : [])[0];
    title.textContent = String(loc?.disassembledName ?? loc?.name ?? `Stop ${stop}`);
    const only = ONLY[String(dash.props.mode ?? '')];
    departures = (Array.isArray(json?.stopEvents) ? json.stopEvents : [])
      .map((e) => {
        const t = e?.transportation ?? {};
        const planned = Date.parse(String(e?.departureTimePlanned ?? ''));
        const estimated = Date.parse(String(e?.departureTimeEstimated ?? ''));
        const cls = Number(t.product?.class);
        return {
          planned,
          at: Number.isFinite(estimated) ? estimated : planned,
          live: Number.isFinite(estimated),
          cls,
          line: String(t.disassembledName ?? t.number ?? '·'),
          dest: String(t.destination?.name ?? 'Departure'),
          platform: String(e?.location?.disassembledName ?? ''),
          cancelled: e?.isCancelled === true,
        };
      })
      .filter((d) => Number.isFinite(d.at) && (!only || d.cls === only))
      .sort((a, b) => a.at - b.at);
    fetchedAt = Date.now();
    note.textContent = '';
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('TfNSW call failed:', err?.code ?? err);
      note.textContent = 'Could not reach Transport for NSW.';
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
      badge.style.background = (PRODUCTS[d.cls] ?? [])[1] ?? '#1a1c1f';
      const where = document.createElement('span');
      where.className = 'where';
      const small = document.createElement('small');
      const late = Math.round((d.at - d.planned) / 60000);
      const bits = [];
      if (d.cancelled) bits.push('Cancelled');
      else if (d.live && late > 0) bits.push(`${late} min late`);
      else if (!d.live) bits.push('scheduled');
      if (d.platform) bits.push(d.platform);
      small.textContent = bits.join(' · ');
      if (d.cancelled || (d.live && late > 0)) small.className = 'warn';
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
  updated.textContent = fetchedAt
    ? `Live · ${new Date(fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : '';
  timer = setTimeout(render, 15000);
}

dash.refresh(120, load);
dash.onProps(load);
