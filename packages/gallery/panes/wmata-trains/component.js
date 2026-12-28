// Next Metrorail trains at a Washington DC station from WMATA's real-time predictions (your
// free key), one row per line and destination; asks every 2 minutes and counts down locally.
const rowsEl = document.getElementById('rows');
const note = document.getElementById('note');
const updated = document.getElementById('updated');
const title = document.getElementById('title');

const LINES = {
  RD: ['RD', '#bf0d3e', '#fff'],
  BL: ['BL', '#009cde', '#fff'],
  OR: ['OR', '#ed8b00', '#1a1c1f'],
  SV: ['SV', '#919d9d', '#1a1c1f'],
  GR: ['GR', '#00b140', '#fff'],
  YL: ['YL', '#ffd100', '#1a1c1f'],
};

class Problem extends Error {}

let trains = [];
let fetchedAt = 0;
let timer = 0;

function codes() {
  return String(dash.props.station ?? '')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z]\d{2}$/.test(c))
    .slice(0, 4);
}

async function load() {
  const list = codes();
  if (!list.length) {
    note.textContent = 'Enter a Metrorail station code (such as A01) in settings.';
    return;
  }
  try {
    const res = await dash.fetch(
      `https://api.wmata.com/StationPrediction.svc/json/GetPrediction/${list.join(',')}`,
      { headers: { api_key: '{{secrets.WMATA_KEY}}' }, cache: 30 },
    );
    if (res.status === 401 || res.status === 403)
      throw new Problem('WMATA refused the key — check it in settings.');
    if (res.status === 429) throw new Problem('WMATA rate limit reached. Trying again soon.');
    if (!res.ok) throw new Problem(`WMATA answered ${res.status}. Check the station code.`);
    /** @type {any} */
    const json = await res.json();
    const now = Date.now();
    trains = (Array.isArray(json?.Trains) ? json.Trains : [])
      .filter((t) => LINES[t?.Line] && t?.DestinationName)
      .map((t) => {
        const min = String(t?.Min ?? '');
        const n = Number(min);
        return {
          line: String(t.Line),
          dest: String(t.DestinationName),
          station: String(t?.LocationName ?? ''),
          cars: String(t?.Car ?? ''),
          label: min === 'ARR' ? 'Arriving' : min === 'BRD' ? 'Boarding' : '',
          at:
            min !== '' && Number.isFinite(n)
              ? now + n * 60000
              : min === 'ARR' || min === 'BRD'
                ? now
                : Infinity,
          known: min === 'ARR' || min === 'BRD' || (min !== '' && Number.isFinite(n)),
        };
      });
    const names = [...new Set(trains.map((t) => t.station).filter(Boolean))];
    title.textContent = names[0] ?? `Station ${list.join(', ')}`;
    fetchedAt = now;
    note.textContent = '';
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('WMATA call failed:', err?.code ?? err);
      note.textContent = 'Could not reach WMATA.';
    }
  }
  render();
}

function render() {
  clearTimeout(timer);
  const groups = new Map();
  for (const t of trains.filter((x) => x.at > Date.now() - 45000).sort((a, b) => a.at - b.at)) {
    const key = `${t.line}|${t.dest}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  rowsEl.replaceChildren(
    ...[...groups.values()].slice(0, 12).map((list) => {
      const first = list[0];
      const [name, bg, fg] = LINES[first.line];
      const li = document.createElement('li');
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = name;
      badge.style.background = bg;
      badge.style.color = fg;
      const where = document.createElement('span');
      where.className = 'where';
      const small = document.createElement('small');
      small.textContent = /^\d+$/.test(first.cars) ? `${first.cars} cars` : '';
      where.append(first.dest, small);
      const times = document.createElement('span');
      times.className = 'times';
      list.slice(0, 3).forEach((t, i) => {
        const m = Math.floor((t.at - Date.now()) / 60000);
        const el = document.createElement(i === 0 ? 'b' : 'span');
        el.textContent = !t.known ? '—' : t.label || (m <= 0 ? 'Now' : `${m} min`);
        if (i === 0 && t.known && (t.label || m <= 0)) el.className = 'now';
        if (i > 0) times.append(' · ');
        times.append(el);
      });
      li.append(badge, where, times);
      return li;
    }),
  );
  if (!groups.size && fetchedAt && !note.textContent)
    note.textContent = 'No trains predicted right now.';
  updated.textContent = fetchedAt
    ? `Live · ${new Date(fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : '';
  timer = setTimeout(render, 15000);
}

dash.refresh(120, load);
dash.onProps(load);
