// Swiss connections from A to B and the departure board at A, from transport.opendata.ch (no
// key): times, delays, changes, platforms, each leg on a timeline and the expected crowding.
const tripRows = document.getElementById('trip-rows');
const rowsEl = document.getElementById('rows');
const note = document.getElementById('note');
const updated = document.getElementById('updated');
const laterBtn = /** @type {HTMLButtonElement} */ (document.getElementById('later'));

const API = 'https://transport.opendata.ch/v1';
const SEATS = { 1: 'Seats free', 2: 'Some seats', 3: 'Crowded' };

let connections = [];
let departures = [];
let page = 0;
let fetchedAt = 0;
let timer = 0;

function parse(s) {
  return Date.parse(String(s ?? '').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
}

function hhmm(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function point(p) {
  const planned = parse(p?.departure ?? p?.arrival);
  const expected = parse(p?.prognosis?.departure ?? p?.prognosis?.arrival) || planned;
  return {
    planned,
    expected,
    delay: Number.isFinite(p?.delay) ? p.delay : Math.round((expected - planned) / 60000),
    platform: String(p?.prognosis?.platform ?? p?.platform ?? ''),
    name: String(p?.station?.name ?? ''),
  };
}

function toConnection(c) {
  const dep = point(c?.from);
  const arr = {
    ...point({
      ...c?.to,
      departure: c?.to?.arrival,
      prognosis: { arrival: c?.to?.prognosis?.arrival },
    }),
  };
  return {
    dep,
    arr,
    transfers: Number(c?.transfers) || 0,
    seats: SEATS[c?.capacity2nd] ?? '',
    legs: (Array.isArray(c?.sections) ? c.sections : []).map((s) => {
      const a = point(s?.departure);
      const b = point({
        departure: s?.arrival?.arrival,
        prognosis: { departure: s?.arrival?.prognosis?.arrival },
      });
      const j = s?.journey;
      return {
        label: j
          ? [j.category, String(j.number ?? '').replace(/^0+(?=\d)/, '')]
              .filter((x) => x && String(x).trim())
              .join(' ')
          : 'Walk',
        walk: !j,
        from: a.expected,
        to: Number.isFinite(b.expected) ? b.expected : a.expected,
      };
    }),
  };
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { cache: 300 });
  if (!res.ok) throw new Error(`status ${res.status}`);
  /** @type {any} */
  const json = await res.json();
  return json;
}

async function loadTrips(more) {
  const from = String(dash.props.from ?? '').trim();
  const to = String(dash.props.to ?? '').trim();
  if (!from || !to) return;
  const q = new URLSearchParams({ from, to, limit: '6' });
  if (more) q.set('page', String(page));
  const json = await get(`/connections?${q}`);
  const list = (Array.isArray(json?.connections) ? json.connections : []).map(toConnection);
  connections = more ? [...connections, ...list] : list;
  document.getElementById('trip-title').textContent =
    json?.from?.name && json?.to?.name ? `${json.from.name} → ${json.to.name}` : `${from} → ${to}`;
  if (!list.length && !more) note.textContent = 'No connections found. Check the two stop names.';
}

async function loadBoard() {
  const station = String(dash.props.from ?? '').trim();
  const q = new URLSearchParams({ station, limit: '40' });
  for (const f of [
    'station/name',
    'stationboard/category',
    'stationboard/number',
    'stationboard/to',
  ])
    q.append('fields[]', f);
  for (const f of ['departure', 'delay', 'platform', 'prognosis/platform', 'prognosis/departure'])
    q.append('fields[]', `stationboard/stop/${f}`);
  const json = await get(`/stationboard?${q}`);
  document.getElementById('board-title').textContent =
    `Departures from ${json?.station?.name ?? station}`;
  departures = (Array.isArray(json?.stationboard) ? json.stationboard : []).map((j) => ({
    ...point(j?.stop),
    line: [j?.category, j?.number].filter((x) => x && String(x).trim()).join(' ') || 'Line',
    dest: String(j?.to ?? ''),
  }));
}

async function load() {
  page = 0;
  note.textContent = '';
  try {
    await Promise.all([loadTrips(false), loadBoard()]);
    fetchedAt = Date.now();
  } catch (err) {
    dash.log('transport.opendata.ch call failed:', err?.code ?? err);
    note.textContent = 'Could not reach the Swiss transport API.';
  }
  render();
}

function times(t) {
  const span = el('span', 'times');
  span.append(el('b', '', hhmm(t.planned)));
  if (t.delay > 0) span.append(el('span', 'late', ` +${t.delay}`));
  return span;
}

function badge(label) {
  const b = el('span', 'badge', label);
  if (/^(IC|ICE|IR|EC|RE|TGV|RJX|EN|NJ)\b/.test(label)) b.style.background = '#a3261b';
  if (label === 'Walk') {
    b.style.background = '#c9f24d';
    b.style.color = '#1a1c1f';
  }
  return b;
}

function renderTrips() {
  const live = connections.filter((c) => c.dep.expected > Date.now() - 60000);
  tripRows.replaceChildren(
    ...live.map((c) => {
      const li = el('li', 'row');
      const lead = el('span', 'badge', c.transfers ? `${c.transfers}×` : 'Direct');
      if (!c.transfers) {
        lead.style.background = '#c9f24d';
        lead.style.color = '#1a1c1f';
      }
      const mins = Math.round((c.arr.expected - c.dep.expected) / 60000);
      const where = el(
        'span',
        'where',
        `${hhmm(c.dep.planned)} → ${hhmm(c.arr.planned)} · ${Math.floor(mins / 60) ? `${Math.floor(mins / 60)} h ` : ''}${mins % 60} min`,
      );
      const bits = [];
      if (c.dep.platform) bits.push(`Pl. ${c.dep.platform}`);
      if (c.seats) bits.push(c.seats);
      if (c.arr.delay > 0) bits.push(`arrives ${c.arr.delay} min late`);
      where.append(el('small', c.arr.delay > 0 ? 'warn' : '', bits.join(' · ')));
      const legs = el('span', 'legs');
      const bar = el('span', 'bar');
      bar.setAttribute('aria-hidden', 'true');
      const total = Math.max(1, c.arr.expected - c.dep.expected);
      for (const l of c.legs) {
        legs.append(badge(l.label));
        const seg = el('i', l.walk ? 'walk' : '');
        seg.style.left = `${Math.max(0, ((l.from - c.dep.expected) / total) * 100)}%`;
        seg.style.width = `${Math.max(2, ((l.to - l.from) / total) * 100)}%`;
        bar.append(seg);
      }
      where.append(legs, bar);
      const t = times(c.dep);
      const m = Math.floor((c.dep.expected - Date.now()) / 60000);
      t.append(el('small', 'track', m <= 0 ? 'now' : `in ${m} min`));
      li.append(lead, where, t);
      return li;
    }),
  );
  if (!live.length && fetchedAt) tripRows.append(el('li', 'empty', 'No upcoming connections.'));
  laterBtn.hidden = !live.length;
}

function renderBoard() {
  const live = departures.filter((d) => d.expected > Date.now() - 30000).slice(0, 25);
  rowsEl.replaceChildren(
    ...live.map((d) => {
      const li = el('li', 'row');
      const where = el('span', 'where', d.dest);
      const m = Math.floor((d.expected - Date.now()) / 60000);
      where.append(el('small', '', m <= 0 ? 'Departing' : `in ${m} min`));
      const t = times(d);
      t.append(el('small', 'track', d.platform ? `Pl. ${d.platform}` : ''));
      li.append(badge(d.line), where, t);
      return li;
    }),
  );
  if (!live.length && fetchedAt)
    rowsEl.append(el('li', 'empty', 'No departures listed right now.'));
}

function render() {
  clearTimeout(timer);
  renderTrips();
  renderBoard();
  updated.textContent = fetchedAt ? `Updated ${hhmm(fetchedAt)}` : '';
  timer = setTimeout(render, 30000);
}

laterBtn.addEventListener('click', async () => {
  laterBtn.disabled = true;
  page += 1;
  try {
    await loadTrips(true);
  } catch (err) {
    dash.log('transport.opendata.ch call failed:', err?.code ?? err);
    note.textContent = 'Could not load later connections.';
  }
  laterBtn.disabled = page >= 4;
  render();
});

for (const tab of document.querySelectorAll('[role="tab"]'))
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('[role="tab"]'))
      t.setAttribute('aria-selected', String(t === tab));
    for (const view of document.querySelectorAll('.view'))
      /** @type {HTMLElement} */ (view).hidden = view.id !== tab.getAttribute('data-tab');
  });

dash.refresh(600, load);
dash.onProps(load);
