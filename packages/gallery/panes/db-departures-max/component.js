// Deutsche Bahn boards for up to three stations (Timetables API, your free DB keys): departures
// or arrivals with live delays and platform changes, a train-type filter and on-time share.
const board = document.getElementById('board');
const note = document.getElementById('note');
const updated = document.getElementById('updated');

const API = 'https://apis.deutschebahn.com/db-api-marketplace/apis/timetables/v1';
const HEADERS = {
  'DB-Client-Id': '{{secrets.DB_CLIENT_ID}}',
  'DB-Api-Key': '{{secrets.DB_API_KEY}}',
  accept: 'application/xml',
};
const LONG = /^(ICE|IC|EC|ECE|RJ|RJX|NJ|EN|TGV|FLX|ES)$/;

class Problem extends Error {}

/** One entry per configured station: { wanted, eva, name, plans: Map, changes: Map, at } */
let stations = [];
const evaCache = new Map();
let kind = 'dp';
let turn = 0;
let timer = 0;
const hidden = new Set();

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

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache });
  if (res.status === 401 || res.status === 403)
    throw new Problem('Deutsche Bahn refused the keys — check the Client ID and API key.');
  if (res.status === 429) throw new Problem('DB rate limit reached. Trying again soon.');
  if (res.status === 404) return null;
  if (!res.ok) throw new Problem(`Deutsche Bahn answered ${res.status}.`);
  // The XML declaration adds nothing here, and some parsers reject its single quotes.
  const text = (await res.text()).replace(/^\s*<\?xml[^>]*\?>/u, '');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length)
    throw new Problem('Deutsche Bahn sent an answer the pane cannot read.');
  return doc;
}

async function resolve(wanted) {
  if (/^\d{7}$/.test(wanted)) return wanted;
  if (evaCache.has(wanted)) return evaCache.get(wanted);
  const doc = await get(`/station/${encodeURIComponent(wanted)}`, 3600);
  const eva = doc?.getElementsByTagName('station')[0]?.getAttribute('eva') ?? '';
  if (!eva) throw new Problem(`No station called “${wanted}” was found.`);
  evaCache.set(wanted, eva);
  return eva;
}

async function refreshStation(st) {
  st.eva = st.eva || (await resolve(st.wanted));
  const now = Date.now();
  for (const ms of [now, now + 3600000]) {
    const p = berlinParts(ms);
    const key = `${p.year}${p.month}${p.day}/${p.hour}`;
    if (st.plans.has(key)) continue;
    const doc = await get(`/plan/${st.eva}/${key}`, 3600);
    st.name = doc?.documentElement.getAttribute('station') || st.name;
    st.plans.set(key, doc ? [...doc.getElementsByTagName('s')] : []);
  }
  while (st.plans.size > 3) st.plans.delete(st.plans.keys().next().value);
  const doc = await get(`/fchg/${st.eva}`, 60);
  st.changes = new Map();
  for (const s of doc ? [...doc.getElementsByTagName('s')] : [])
    st.changes.set(s.getAttribute('id'), s);
  st.at = now;
}

function setup() {
  const raw = Array.isArray(dash.props.stations) ? dash.props.stations : [];
  const wanted = [...new Set(raw.map((s) => String(s ?? '').trim()).filter(Boolean))].slice(0, 3);
  stations = wanted.map(
    (w) =>
      stations.find((s) => s.wanted === w) ?? {
        wanted: w,
        eva: '',
        name: w,
        plans: new Map(),
        changes: new Map(),
        at: 0,
      },
  );
}

async function run(list) {
  try {
    for (const st of list) await refreshStation(st);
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

/** First run and settings changes refresh every station; after that one station per tick. */
function loadAll() {
  setup();
  if (!stations.length) {
    note.textContent = 'Add station names or EVA numbers in settings.';
    return;
  }
  return run(stations);
}

function tick() {
  if (!stations.length) return loadAll();
  turn = (turn + 1) % stations.length;
  return run([stations[turn]]);
}

function group(cat) {
  if (cat === 'S') return 'sbahn';
  return LONG.test(cat) ? 'long' : 'regional';
}

function trains(st) {
  const out = [];
  const seen = new Set();
  for (const list of st.plans.values())
    for (const s of list) {
      const id = s.getAttribute('id');
      const ev = s.getElementsByTagName(kind)[0];
      if (!ev || seen.has(id)) continue;
      seen.add(id);
      const tl = s.getElementsByTagName('tl')[0];
      const ch = st.changes.get(id)?.getElementsByTagName(kind)[0];
      const planned = berlin(ev.getAttribute('pt'));
      const expected = berlin(ch?.getAttribute('ct')) || planned;
      const path = (ch?.getAttribute('cpth') ?? ev.getAttribute('ppth') ?? '')
        .split('|')
        .filter(Boolean);
      const cat = tl?.getAttribute('c') ?? '';
      const line = ev.getAttribute('l');
      const pp = ev.getAttribute('pp') ?? '';
      const cp = ch?.getAttribute('cp') ?? '';
      out.push({
        planned,
        expected,
        delay: Math.round((expected - planned) / 60000),
        known: Boolean(ch),
        name: line
          ? /^\d/.test(line)
            ? `${cat}${cat === 'S' ? '' : ' '}${line}`
            : line
          : `${cat} ${tl?.getAttribute('n') ?? ''}`.trim(),
        group: group(cat),
        other: (kind === 'dp' ? path[path.length - 1] : path[0]) ?? 'Train',
        via: path.length > 1 ? (kind === 'dp' ? path[0] : path[path.length - 1]) : '',
        platform: cp || pp,
        moved: Boolean(cp && cp !== pp),
        cancelled: ch?.getAttribute('cs') === 'c',
      });
    }
  return out
    .filter((t) => Number.isFinite(t.planned) && !hidden.has(t.group))
    .sort((a, b) => a.planned - b.planned);
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function hhmm(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function render() {
  clearTimeout(timer);
  const per = Math.min(20, Math.max(3, Number(dash.props.perStation) || 8));
  board.replaceChildren(
    ...stations.map((st) => {
      const card = el('section', 'card');
      const all = trains(st).filter((t) => t.expected > Date.now() - 30000);
      const h = el('h3', '', st.name);
      const running = all.filter((t) => !t.cancelled);
      const onTime = running.filter((t) => t.delay < 6).length;
      if (running.length)
        h.append(el('small', '', `${Math.round((onTime / running.length) * 100)}% on time`));
      const bar = el('span', 'bar');
      bar.setAttribute('aria-hidden', 'true');
      const fill = el('i');
      fill.style.left = '0';
      fill.style.background = '#c9f24d';
      fill.style.width = running.length ? `${(onTime / running.length) * 100}%` : '0';
      bar.append(fill);
      const ul = el('ul');
      for (const t of all.slice(0, per)) {
        const li = el('li', t.cancelled ? 'row cancelled' : 'row');
        const badge = el('span', 'badge', t.name);
        if (t.group === 'long') badge.style.background = '#a3261b';
        if (t.group === 'sbahn') badge.style.background = '#3f5800';
        const where = el('span', 'where', t.other);
        where.append(
          el(
            'small',
            t.cancelled ? 'warn' : '',
            t.cancelled ? 'Cancelled' : t.via ? `via ${t.via}` : '',
          ),
        );
        const times = el('span', 'times');
        times.append(el('b', '', hhmm(t.planned)));
        if (t.delay > 0 && !t.cancelled) times.append(el('span', 'late', ` +${t.delay}`));
        times.append(
          el('small', t.moved ? 'track moved' : 'track', t.platform ? `Pl. ${t.platform}` : ''),
        );
        li.append(badge, where, times);
        ul.append(li);
      }
      card.append(h, bar, all.length ? ul : el('p', 'empty', 'No trains in the next two hours.'));
      return card;
    }),
  );
  const last = Math.max(0, ...stations.map((s) => s.at));
  updated.textContent = last ? `Live · ${hhmm(last)}` : '';
  timer = setTimeout(render, 30000);
}

for (const tab of document.querySelectorAll('[role="tab"]'))
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('[role="tab"]'))
      t.setAttribute('aria-selected', String(t === tab));
    kind = tab.getAttribute('data-kind') === 'ar' ? 'ar' : 'dp';
    render();
  });

for (const chip of document.querySelectorAll('#kinds button'))
  chip.addEventListener('click', () => {
    const g = chip.getAttribute('data-group');
    if (hidden.has(g)) hidden.delete(g);
    else hidden.add(g);
    chip.setAttribute('aria-pressed', String(!hidden.has(g)));
    render();
  });

dash.refresh(180, tick);
dash.onProps(loadAll);
