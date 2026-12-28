// A Metrorail board for several DC stations (one WMATA predictions call, your free key), with a
// line filter, the current rail incidents and the elevator and escalator outages at your stations.
const board = document.getElementById('board');
const incEl = document.getElementById('incidents');
const elevEl = document.getElementById('elevators');
const linesEl = document.getElementById('lines');
const note = document.getElementById('note');
const updated = document.getElementById('updated');

const LINES = {
  RD: ['Red', '#bf0d3e', '#fff'],
  BL: ['Blue', '#009cde', '#fff'],
  OR: ['Orange', '#ed8b00', '#1a1c1f'],
  SV: ['Silver', '#919d9d', '#1a1c1f'],
  GR: ['Green', '#00b140', '#fff'],
  YL: ['Yellow', '#ffd100', '#1a1c1f'],
};
const API = 'https://api.wmata.com';
const HEADERS = { api_key: '{{secrets.WMATA_KEY}}' };

class Problem extends Error {}

let stations = [];
let incidents = [];
let outages = [];
let fetchedAt = 0;
let infoAt = 0;
let timer = 0;
const hidden = new Set();

/** Each entry is one station: one code, or the codes of a transfer station joined by commas. */
function entries() {
  const raw = Array.isArray(dash.props.stations) ? dash.props.stations : [];
  return raw
    .map((s) =>
      String(s ?? '')
        .split(',')
        .map((c) => c.trim().toUpperCase())
        .filter((c) => /^[A-Z]\d{2}$/.test(c)),
    )
    .filter((codes) => codes.length)
    .slice(0, 5);
}

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache });
  if (res.status === 401 || res.status === 403)
    throw new Problem('WMATA refused the key — check it in settings.');
  if (res.status === 429) throw new Problem('WMATA rate limit reached. Trying again soon.');
  if (!res.ok) throw new Problem(`WMATA answered ${res.status}. Check the station codes.`);
  /** @type {any} */
  const json = await res.json();
  return json;
}

async function load() {
  const list = entries();
  if (!list.length) {
    note.textContent = 'Add Metrorail station codes (such as A01,C01) in settings.';
    return;
  }
  try {
    const all = list.flat();
    const json = await get(`/StationPrediction.svc/json/GetPrediction/${all.join(',')}`, 30);
    const now = Date.now();
    const per = Math.min(10, Math.max(1, Number(dash.props.perStation) || 4));
    const trains = (Array.isArray(json?.Trains) ? json.Trains : []).filter(
      (t) => LINES[t?.Line] && t?.DestinationName,
    );
    stations = list.map((codes) => {
      const mine = trains.filter((t) => codes.includes(String(t?.LocationCode)));
      return {
        codes,
        per,
        name: String(mine[0]?.LocationName ?? codes.join(', ')),
        trains: mine.map((t) => {
          const min = String(t?.Min ?? '');
          const n = Number(min);
          return {
            line: String(t.Line),
            dest: String(t.DestinationName),
            cars: String(t?.Car ?? ''),
            track: String(t?.Group ?? ''),
            label: min === 'ARR' ? 'ARR' : min === 'BRD' ? 'BRD' : '',
            at:
              min !== '' && Number.isFinite(n)
                ? now + n * 60000
                : min === 'ARR' || min === 'BRD'
                  ? now
                  : Infinity,
            known: min === 'ARR' || min === 'BRD' || (min !== '' && Number.isFinite(n)),
          };
        }),
      };
    });
    fetchedAt = now;
    note.textContent = '';
    if (now - infoAt > 14 * 60000) {
      infoAt = now;
      const [inc, elev] = await Promise.all([
        get('/Incidents.svc/json/Incidents', 300),
        get('/Incidents.svc/json/ElevatorIncidents', 600),
      ]);
      incidents = (Array.isArray(inc?.Incidents) ? inc.Incidents : []).map((i) => ({
        type: String(i?.IncidentType ?? 'Alert'),
        text: String(i?.Description ?? ''),
        lines: String(i?.LinesAffected ?? '')
          .split(/[;,\s]+/)
          .filter((l) => LINES[l]),
        at: Date.parse(String(i?.DateUpdated ?? '')),
      }));
      outages = (Array.isArray(elev?.ElevatorIncidents) ? elev.ElevatorIncidents : []).map((e) => ({
        code: String(e?.StationCode ?? ''),
        station: String(e?.StationName ?? ''),
        unit: String(e?.UnitType ?? '').toLowerCase() === 'escalator' ? 'Escalator' : 'Elevator',
        where: String(e?.LocationDescription ?? ''),
        why: String(e?.SymptomDescription ?? ''),
        back: String(e?.EstimatedReturnToService ?? ''),
      }));
    }
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('WMATA call failed:', err?.code ?? err);
      note.textContent = 'Could not reach WMATA.';
    }
  }
  render();
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function badge(line) {
  const [name, bg, fg] = LINES[line];
  const b = el('span', 'badge', line);
  b.title = `${name} Line`;
  b.style.background = bg;
  b.style.color = fg;
  return b;
}

function myLines() {
  const set = new Set();
  for (const s of stations) for (const t of s.trains) set.add(t.line);
  return set;
}

function renderBoard() {
  linesEl.replaceChildren(
    ...[...myLines()].map((line) => {
      const b = el('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(!hidden.has(line)));
      const dot = el('i');
      dot.style.background = LINES[line][1];
      b.append(dot, LINES[line][0]);
      b.addEventListener('click', () => {
        if (hidden.has(line)) hidden.delete(line);
        else hidden.add(line);
        render();
      });
      return b;
    }),
  );
  board.replaceChildren(
    ...stations.map((s) => {
      const card = el('section', 'card');
      const h = el('h3', '', s.name);
      h.append(el('small', '', s.codes.join(' · ')));
      const groups = new Map();
      for (const t of s.trains
        .filter((x) => x.at > Date.now() - 45000 && !hidden.has(x.line))
        .sort((a, b) => a.at - b.at)) {
        const key = `${t.line}|${t.dest}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(t);
      }
      const ul = el('ul');
      for (const g of [...groups.values()].slice(0, s.per)) {
        const first = g[0];
        const li = el('li', 'row');
        const where = el('span', 'where', first.dest);
        const bits = [];
        if (/^\d+$/.test(first.cars)) bits.push(`${first.cars} cars`);
        if (first.track) bits.push(`track ${first.track}`);
        where.append(el('small', '', bits.join(' · ')));
        const times = el('span', 'times');
        g.slice(0, 3).forEach((t, i) => {
          const m = Math.floor((t.at - Date.now()) / 60000);
          const now = t.known && (t.label || m <= 0);
          if (i > 0) times.append(' · ');
          times.append(
            el(
              i === 0 ? 'b' : 'span',
              i === 0 && now ? 'now' : '',
              !t.known ? '—' : t.label || (m <= 0 ? 'Now' : `${m} min`),
            ),
          );
        });
        li.append(badge(first.line), where, times);
        ul.append(li);
      }
      card.append(h, groups.size ? ul : el('p', 'empty', 'No trains predicted right now.'));
      return card;
    }),
  );
}

function renderInfo() {
  const lines = myLines();
  const codes = new Set(stations.flatMap((s) => s.codes));
  const mineInc = (i) => i.lines.some((l) => lines.has(l));
  const inc = incidents.slice().sort((a, b) => Number(mineInc(b)) - Number(mineInc(a)));
  incEl.replaceChildren(
    ...(inc.length
      ? inc.map((i) => {
          const li = el('li', mineInc(i) ? 'mine' : '');
          const b = el('b');
          b.append(el('span', 'tag', i.type));
          for (const l of i.lines) b.append(badge(l), ' ');
          li.append(b, el('p', '', i.text));
          if (Number.isFinite(i.at))
            li.append(
              el(
                'p',
                '',
                `Updated ${new Date(i.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`,
              ),
            );
          return li;
        })
      : [el('li', 'empty', 'No rail incidents reported.')]),
  );
  const out = outages.slice().sort((a, b) => Number(codes.has(b.code)) - Number(codes.has(a.code)));
  elevEl.replaceChildren(
    ...(out.length
      ? out.map((o) => {
          const li = el('li', codes.has(o.code) ? 'mine' : '');
          const b = el('b');
          b.append(el('span', 'tag', o.unit), o.station || o.code);
          li.append(b, el('p', '', [o.where, o.why].filter(Boolean).join(' — ')));
          const back = Date.parse(o.back);
          if (Number.isFinite(back))
            li.append(
              el(
                'p',
                '',
                `Expected back ${new Date(back).toLocaleDateString([], { month: 'short', day: 'numeric' })}`,
              ),
            );
          return li;
        })
      : [el('li', 'empty', 'No elevator or escalator outages reported.')]),
  );
  const nInc = inc.filter(mineInc).length;
  const nOut = out.filter((o) => codes.has(o.code)).length;
  document.getElementById('inc-count').textContent = nInc ? String(nInc) : '';
  document.getElementById('elev-count').textContent = nOut ? String(nOut) : '';
}

function render() {
  clearTimeout(timer);
  renderBoard();
  renderInfo();
  updated.textContent = fetchedAt
    ? `Live · ${new Date(fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : '';
  timer = setTimeout(render, 15000);
}

for (const tab of document.querySelectorAll('[role="tab"]'))
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('[role="tab"]'))
      t.setAttribute('aria-selected', String(t === tab));
    const name = tab.getAttribute('data-tab');
    for (const view of document.querySelectorAll('.view'))
      /** @type {HTMLElement} */ (view).hidden = view.id !== name;
    linesEl.hidden = name !== 'board';
  });

dash.refresh(180, load);
dash.onProps(() => {
  infoAt = 0;
  load();
});
