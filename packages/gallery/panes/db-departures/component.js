// Departure board of a German railway station from Deutsche Bahn's Timetables API (your free
// DB API Marketplace keys): the planned hour plus live changes, delays, platforms, cancellations.
const rowsEl = document.getElementById('rows');
const note = document.getElementById('note');
const updated = document.getElementById('updated');
const title = document.getElementById('title');

const API = 'https://apis.deutschebahn.com/db-api-marketplace/apis/timetables/v1';
const HEADERS = {
  'DB-Client-Id': '{{secrets.DB_CLIENT_ID}}',
  'DB-Api-Key': '{{secrets.DB_API_KEY}}',
  accept: 'application/xml',
};

class Problem extends Error {}

const plans = new Map();
let eva = '';
let evaFor = '';
let stationName = '';
let changes = new Map();
let fetchedAt = 0;
let timer = 0;

/** Wall-clock parts of a moment in Berlin. */
function berlinParts(ms) {
  /** @type {Record<string, string>} */
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin',
    hourCycle: 'h23',
    year: '2-digit',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(ms)))
    parts[p.type] = p.value;
  return parts;
}

/** DB times are YYMMDDHHmm in Berlin time. */
function berlin(s) {
  const m = /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(String(s ?? ''));
  if (!m) return NaN;
  const guess = Date.UTC(
    2000 + Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
  );
  const p = berlinParts(guess);
  const shown = Date.UTC(
    2000 + Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
  );
  return guess - (shown - guess);
}

function xml(text) {
  // The XML declaration adds nothing here, and some parsers reject its single quotes.
  const doc = new DOMParser().parseFromString(
    text.replace(/^\s*<\?xml[^>]*\?>/u, ''),
    'application/xml',
  );
  if (doc.getElementsByTagName('parsererror').length)
    throw new Problem('Deutsche Bahn sent an answer the pane cannot read.');
  return doc;
}

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache });
  if (res.status === 401 || res.status === 403)
    throw new Problem('Deutsche Bahn refused the keys — check the Client ID and API key.');
  if (res.status === 429) throw new Problem('DB rate limit reached. Trying again soon.');
  if (res.status === 404) return null;
  if (!res.ok) throw new Problem(`Deutsche Bahn answered ${res.status}.`);
  return xml(await res.text());
}

async function resolve() {
  const wanted = String(dash.props.station ?? '').trim();
  if (/^\d{7}$/.test(wanted)) return wanted;
  if (wanted === evaFor && eva) return eva;
  const doc = await get(`/station/${encodeURIComponent(wanted)}`, 3600);
  const st = doc?.getElementsByTagName('station')[0];
  if (!st) throw new Problem(`No station called “${wanted}” was found.`);
  evaFor = wanted;
  return st.getAttribute('eva') ?? '';
}

async function plan(id, ms) {
  const p = berlinParts(ms);
  const key = `${id}/${p.year}${p.month}${p.day}/${p.hour}`;
  if (!plans.has(key)) {
    const doc = await get(`/plan/${key}`, 3600);
    const name = doc?.documentElement.getAttribute('station');
    if (name) stationName = name;
    plans.set(key, doc ? [...doc.getElementsByTagName('s')] : []);
  }
  return plans.get(key);
}

async function load() {
  if (!String(dash.props.station ?? '').trim()) {
    note.textContent = 'Enter a station name or EVA number in settings.';
    return;
  }
  try {
    const id = await resolve();
    if (id !== eva) {
      plans.clear();
      stationName = '';
    }
    eva = id;
    const now = Date.now();
    await plan(id, now);
    await plan(id, now + 3600000);
    for (const key of plans.keys()) if (!key.startsWith(`${id}/`)) plans.delete(key);
    const doc = await get(`/fchg/${id}`, 60);
    changes = new Map();
    for (const s of doc ? [...doc.getElementsByTagName('s')] : [])
      changes.set(s.getAttribute('id'), s);
    if (doc?.documentElement.getAttribute('station'))
      stationName = doc.documentElement.getAttribute('station');
    fetchedAt = now;
    note.textContent = '';
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('DB call failed:', err?.code ?? err);
      note.textContent = 'Could not reach Deutsche Bahn.';
    }
  }
  render();
}

function departuresNow() {
  const out = [];
  const seen = new Set();
  for (const list of plans.values())
    for (const s of list) {
      const id = s.getAttribute('id');
      const dp = s.getElementsByTagName('dp')[0];
      if (!dp || seen.has(id)) continue;
      seen.add(id);
      const tl = s.getElementsByTagName('tl')[0];
      const ch = changes.get(id)?.getElementsByTagName('dp')[0];
      const planned = berlin(dp.getAttribute('pt'));
      const expected = berlin(ch?.getAttribute('ct')) || planned;
      const path = (ch?.getAttribute('cpth') ?? dp.getAttribute('ppth') ?? '')
        .split('|')
        .filter(Boolean);
      const cat = tl?.getAttribute('c') ?? '';
      const line = dp.getAttribute('l');
      const pp = dp.getAttribute('pp') ?? '';
      const cp = ch?.getAttribute('cp') ?? '';
      out.push({
        planned,
        expected,
        delay: Math.round((expected - planned) / 60000),
        name: line
          ? /^\d/.test(line)
            ? `${cat}${cat === 'S' ? '' : ' '}${line}`
            : line
          : `${cat} ${tl?.getAttribute('n') ?? ''}`.trim(),
        long: /^(ICE|IC|EC|ECE|RJ|RJX|NJ|EN|TGV|FLX)$/.test(cat),
        dest: path[path.length - 1] ?? 'Train',
        via: path.slice(0, -1).slice(0, 2).join(', '),
        platform: cp || pp,
        moved: Boolean(cp && cp !== pp),
        cancelled: ch?.getAttribute('cs') === 'c',
      });
    }
  return out.filter((d) => Number.isFinite(d.planned)).sort((a, b) => a.planned - b.planned);
}

function hhmm(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function render() {
  clearTimeout(timer);
  title.textContent = stationName || 'Deutsche Bahn';
  const live = departuresNow()
    .filter((d) => d.expected > Date.now() - 30000)
    .slice(0, 16);
  rowsEl.replaceChildren(
    ...live.map((d) => {
      const li = document.createElement('li');
      if (d.cancelled) li.className = 'cancelled';
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = d.name;
      if (d.long) badge.style.background = '#a3261b';
      const where = document.createElement('span');
      where.className = 'where';
      const small = document.createElement('small');
      small.textContent = d.cancelled ? 'Cancelled' : d.via ? `via ${d.via}` : '';
      if (d.cancelled) small.className = 'warn';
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
      track.textContent = d.platform ? `Pl. ${d.platform}` : '';
      times.append(track);
      li.append(badge, where, times);
      return li;
    }),
  );
  if (!live.length && fetchedAt && !note.textContent)
    note.textContent = 'No departures in the next two hours.';
  updated.textContent = fetchedAt ? `Live · ${hhmm(fetchedAt)}` : '';
  timer = setTimeout(render, 30000);
}

dash.refresh(180, load);
dash.onProps(load);
