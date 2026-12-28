// The departure board of a Swiss public transport stop from transport.opendata.ch (no key):
// line, destination, time, delay and platform; asks every 10 minutes, drops departed services.
const rowsEl = document.getElementById('rows');
const note = document.getElementById('note');
const updated = document.getElementById('updated');
const title = document.getElementById('title');

const MODES = { Train: 'train', Tram: 'tram', Bus: 'bus', Boat: 'ship', Cableway: 'cableway' };

let departures = [];
let fetchedAt = 0;
let timer = 0;

/** The API sends offsets as +0100; some browsers only read +01:00. */
function parse(s) {
  return Date.parse(String(s ?? '').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
}

function hhmm(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

async function load() {
  const station = String(dash.props.station ?? '').trim();
  if (!station) {
    note.textContent = 'Enter a Swiss stop or station in settings.';
    return;
  }
  const q = new URLSearchParams({ station, limit: '60' });
  for (const f of [
    'station/name',
    'stationboard/category',
    'stationboard/number',
    'stationboard/to',
  ])
    q.append('fields[]', f);
  for (const f of ['departure', 'delay', 'platform', 'prognosis/platform', 'prognosis/departure'])
    q.append('fields[]', `stationboard/stop/${f}`);
  const mode = MODES[String(dash.props.mode ?? '')];
  if (mode) q.append('transportations[]', mode);
  try {
    const res = await dash.fetch(`https://transport.opendata.ch/v1/stationboard?${q}`, {
      cache: 300,
    });
    if (res.status === 429) throw new Error('busy');
    if (!res.ok) {
      note.textContent = `The transport API answered ${res.status}.`;
      return render();
    }
    /** @type {any} */
    const json = await res.json();
    if (!json?.station) {
      departures = [];
      note.textContent = `No stop called “${station}” was found.`;
      return render();
    }
    title.textContent = String(json.station.name ?? station);
    departures = (Array.isArray(json.stationboard) ? json.stationboard : [])
      .map((j) => {
        const stop = j?.stop ?? {};
        const planned = parse(stop.departure);
        const expected = parse(stop.prognosis?.departure) || planned;
        const platform = String(stop.prognosis?.platform ?? stop.platform ?? '');
        return {
          planned,
          expected,
          delay: Number.isFinite(stop.delay)
            ? stop.delay
            : Math.round((expected - planned) / 60000),
          line: [j?.category, j?.number].filter((x) => x && String(x).trim()).join(' ') || 'Line',
          dest: String(j?.to ?? ''),
          platform,
          moved: Boolean(stop.prognosis?.platform && stop.prognosis.platform !== stop.platform),
        };
      })
      .filter((d) => Number.isFinite(d.planned));
    fetchedAt = Date.now();
    note.textContent = '';
  } catch (err) {
    dash.log('transport.opendata.ch call failed:', err?.code ?? err);
    note.textContent = 'Could not reach the Swiss transport API.';
  }
  render();
}

function render() {
  clearTimeout(timer);
  const live = departures.filter((d) => d.expected > Date.now() - 30000).slice(0, 16);
  rowsEl.replaceChildren(
    ...live.map((d) => {
      const li = document.createElement('li');
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = d.line;
      if (/^(IC|ICE|IR|EC|RE|TGV|RJX|EN|NJ)\b/.test(d.line)) badge.style.background = '#a3261b';
      const where = document.createElement('span');
      where.className = 'where';
      const small = document.createElement('small');
      const m = Math.floor((d.expected - Date.now()) / 60000);
      small.textContent = m <= 0 ? 'Departing' : `in ${m} min`;
      where.append(d.dest, small);
      const times = document.createElement('span');
      times.className = 'times';
      const b = document.createElement('b');
      b.textContent = hhmm(d.planned);
      times.append(b);
      if (d.delay > 0) {
        const late = document.createElement('span');
        late.className = 'late';
        late.textContent = ` +${d.delay}`;
        times.append(late);
      }
      const track = document.createElement('small');
      track.className = d.moved ? 'track moved' : 'track';
      track.textContent = d.platform ? `Pl. ${d.platform}` : '';
      times.append(track);
      li.append(badge, where, times);
      return li;
    }),
  );
  if (!live.length && fetchedAt && !note.textContent)
    note.textContent = 'No departures listed right now.';
  updated.textContent = fetchedAt ? `Updated ${hhmm(fetchedAt)}` : '';
  timer = setTimeout(render, 30000);
}

dash.refresh(600, load);
dash.onProps(load);
