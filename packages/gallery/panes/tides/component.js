// Shows the next high and low tide at a NOAA station, rising or falling, and the tides after
// that. Predictions are asked for every 30 minutes; times are shown in the viewer's time zone.
const HOST = 'https://api.tidesandcurrents.noaa.gov/';
const $ = (id) => document.getElementById(id);

function status(text) {
  $('status').hidden = !text;
  $('status').textContent = text;
}

// NOAA's GMT times look like "2026-11-15 17:14".
const parse = (t) => Date.parse(`${String(t).replace(' ', 'T')}:00Z`);
const pad = (n) => String(n).padStart(2, '0');

/** An hour-aligned UTC start, so the URL (and the proxy cache) stays the same for an hour. */
function beginDate(hoursBack) {
  const d = new Date(Date.now() - hoursBack * 3_600_000);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}%20${pad(d.getUTCHours())}:00`;
}

const clock = (ms) =>
  new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(ms);
const dayClock = (ms) =>
  new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(ms);

function until(ms) {
  const min = Math.round((ms - Date.now()) / 60_000);
  if (min < 60) return `in ${Math.max(min, 1)} min`;
  return `in ${Math.floor(min / 60)}h ${pad(min % 60)}m`;
}

async function stationName(id) {
  const key = `station:${id}`;
  const saved = /** @type {any} */ (await dash.storage.get(key));
  if (saved && typeof saved.name === 'string') return saved;
  try {
    const res = await dash.fetch(`${HOST}mdapi/prod/webapi/stations/${id}.json`, { cache: 3600 });
    if (!res.ok) return { name: `Station ${id}`, state: '' };
    const s = /** @type {any} */ (await res.json()).stations?.[0];
    if (!s || typeof s.name !== 'string') return { name: `Station ${id}`, state: '' };
    const meta = { name: s.name, state: typeof s.state === 'string' ? s.state : '' };
    await dash.storage.set(key, meta);
    return meta;
  } catch {
    return { name: `Station ${id}`, state: '' };
  }
}

function tile(id, tide, unit) {
  const box = $(id);
  box.querySelector('.time').textContent = tide ? clock(tide.at) : '–';
  box.querySelector('.sub').textContent = tide
    ? `${tide.v.toFixed(1)} ${unit} · ${until(tide.at)}`
    : 'None in the next 2 days';
}

async function load() {
  const id = String(dash.props.station ?? '').trim();
  const metric = dash.props.units === 'metres';
  const unit = metric ? 'm' : 'ft';
  if (!/^[0-9A-Za-z]{5,10}$/u.test(id)) return status('Set a NOAA station ID, such as 9414290.');
  try {
    const meta = await stationName(id);
    $('station').textContent = meta.state ? `${meta.name}, ${meta.state}` : meta.name;
    const res = await dash.fetch(
      `${HOST}api/prod/datagetter?product=predictions&station=${id}&begin_date=${beginDate(1)}&range=48&datum=MLLW&interval=hilo&units=${metric ? 'metric' : 'english'}&time_zone=gmt&format=json&application=dotpane`,
      { cache: 3600 },
    );
    const body = /** @type {any} */ (await res.json().catch(() => ({})));
    if (!res.ok || !Array.isArray(body.predictions)) {
      const why = String(body.error?.message ?? '').trim();
      return status(why ? `NOAA: ${why}` : `NOAA answered ${res.status}. Check the station ID.`);
    }
    const tides = body.predictions
      .map((p) => ({ at: parse(p.t), v: Number(p.v), high: p.type === 'H' }))
      .filter((p) => Number.isFinite(p.at) && Number.isFinite(p.v));
    const now = Date.now();
    const ahead = tides.filter((t) => t.at > now);
    tile(
      'high',
      ahead.find((t) => t.high),
      unit,
    );
    tile(
      'low',
      ahead.find((t) => !t.high),
      unit,
    );
    const trend = $('trend');
    trend.textContent = ahead[0] ? (ahead[0].high ? '↑ Rising' : '↓ Falling') : '';
    trend.className = `trend${ahead[0]?.high ? ' rising' : ''}`;
    // Upcoming tides; if NOAA's answer is all in the past, show it as it is.
    const shown = ahead.length > 0 ? ahead.slice(0, 6) : tides.slice(-6);
    $('list').replaceChildren(
      ...shown.map((t) => {
        const li = document.createElement('li');
        li.className = t.at < now ? 'past' : '';
        const kind = document.createElement('span');
        kind.className = `kind ${t.high ? 'h' : 'l'}`;
        kind.textContent = t.high ? 'H' : 'L';
        kind.title = t.high ? 'High tide' : 'Low tide';
        const when = document.createElement('span');
        when.textContent = dayClock(t.at);
        const height = document.createElement('span');
        height.textContent = `${t.v.toFixed(1)} ${unit}`;
        li.append(kind, when, height);
        return li;
      }),
    );
    status(ahead.length > 0 ? '' : 'These tides are in the past; waiting for new predictions.');
  } catch (err) {
    status(`Could not reach NOAA (${err?.code ?? err?.message ?? 'error'}).`);
    dash.log('NOAA call failed:', err?.code ?? err);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
