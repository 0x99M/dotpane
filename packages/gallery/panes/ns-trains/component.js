// Departures from a Dutch railway station from the NS Reisinformatie API (your free key):
// time, delay, train type, destination, track changes and cancellations; asks every 2 minutes.
const rowsEl = document.getElementById('rows');
const note = document.getElementById('note');
const updated = document.getElementById('updated');
const title = document.getElementById('title');

const NAMES = {
  ASD: 'Amsterdam Centraal',
  ASS: 'Amsterdam Sloterdijk',
  ASDZ: 'Amsterdam Zuid',
  RTD: 'Rotterdam Centraal',
  GVC: 'Den Haag Centraal',
  HGV: 'Den Haag HS',
  UT: 'Utrecht Centraal',
  EHV: 'Eindhoven Centraal',
  SHL: 'Schiphol Airport',
  LEDN: 'Leiden Centraal',
  HLM: 'Haarlem',
  AMF: 'Amersfoort Centraal',
  ZL: 'Zwolle',
  GN: 'Groningen',
  NM: 'Nijmegen',
  AH: 'Arnhem Centraal',
  BD: 'Breda',
  HT: "'s-Hertogenbosch",
  MT: 'Maastricht',
  DT: 'Delft',
  GD: 'Gouda',
};

/** NS sends offsets as +0100; some browsers only read +01:00. */
function parse(s) {
  return Date.parse(String(s ?? '').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
}

class Problem extends Error {}

let departures = [];
let fetchedAt = 0;
let timer = 0;

function station() {
  const code = String(dash.props.station ?? '').trim();
  return /^[A-Za-z0-9]{1,8}$/.test(code) ? code.toUpperCase() : '';
}

function hhmm(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

async function load() {
  const code = station();
  if (!code) {
    note.textContent = 'Enter an NS station code (such as UT or ASD) in settings.';
    return;
  }
  try {
    const res = await dash.fetch(
      `https://gateway.apiportal.ns.nl/reisinformatie-api/api/v2/departures?station=${code}&maxJourneys=25`,
      { headers: { 'Ocp-Apim-Subscription-Key': '{{secrets.NS_KEY}}' }, cache: 60 },
    );
    if (res.status === 401 || res.status === 403)
      throw new Problem('NS refused the key — check it in settings.');
    if (res.status === 429) throw new Problem('NS rate limit reached. Trying again soon.');
    if (!res.ok) throw new Problem(`NS answered ${res.status}. Check the station code.`);
    /** @type {any} */
    const json = await res.json();
    const list = Array.isArray(json?.payload?.departures) ? json.payload.departures : [];
    departures = list
      .map((d) => {
        const planned = parse(d?.plannedDateTime ?? '');
        const actual = parse(d?.actualDateTime ?? '') || planned;
        const messages = Array.isArray(d?.messages) ? d.messages : [];
        return {
          planned,
          actual,
          delay: Math.round((actual - planned) / 60000),
          kind: String(d?.product?.shortCategoryName ?? d?.trainCategory ?? ''),
          dest: String(d?.direction ?? 'Train'),
          track: String(d?.actualTrack ?? d?.plannedTrack ?? ''),
          moved: Boolean(d?.actualTrack && d?.plannedTrack && d.actualTrack !== d.plannedTrack),
          cancelled: d?.cancelled === true,
          via: (Array.isArray(d?.routeStations) ? d.routeStations : [])
            .slice(0, 3)
            .map((s) => String(s?.mediumName ?? ''))
            .filter(Boolean)
            .join(', '),
          message: String(messages[0]?.message ?? ''),
        };
      })
      .filter((d) => Number.isFinite(d.planned));
    title.textContent = NAMES[code] ?? `Station ${code}`;
    fetchedAt = Date.now();
    note.textContent = '';
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('NS call failed:', err?.code ?? err);
      note.textContent = 'Could not reach NS.';
    }
  }
  render();
}

function render() {
  clearTimeout(timer);
  const live = departures.filter((d) => d.actual > Date.now() - 30000).slice(0, 14);
  rowsEl.replaceChildren(
    ...live.map((d) => {
      const li = document.createElement('li');
      if (d.cancelled) li.className = 'cancelled';
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = d.kind || 'NS';
      if (d.kind === 'SPR') badge.style.background = '#555d6a';
      const where = document.createElement('span');
      where.className = 'where';
      const small = document.createElement('small');
      small.textContent = d.cancelled ? 'Cancelled' : d.message || (d.via ? `via ${d.via}` : '');
      if (d.cancelled || d.message) small.className = 'warn';
      where.append(d.dest, small);
      const times = document.createElement('span');
      times.className = 'times';
      const b = document.createElement('b');
      b.textContent = hhmm(d.planned);
      times.append(b);
      if (d.delay > 0 && !d.cancelled) {
        const late = document.createElement('span');
        late.className = 'late';
        late.textContent = ` +${d.delay}`;
        times.append(late);
      }
      const track = document.createElement('small');
      track.className = d.moved ? 'track moved' : 'track';
      track.textContent = d.track ? `Track ${d.track}` : '';
      times.append(track);
      li.append(badge, where, times);
      return li;
    }),
  );
  if (!live.length && fetchedAt && !note.textContent)
    note.textContent = 'No departures in the next hour.';
  updated.textContent = fetchedAt ? `Live · ${hhmm(fetchedAt)}` : '';
  timer = setTimeout(render, 30000);
}

dash.refresh(120, load);
dash.onProps(load);
