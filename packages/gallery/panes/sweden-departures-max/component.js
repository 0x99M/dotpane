// Departures from up to three Swedish stops (Trafiklab realtime API, your free key), with a mode
// filter and the deviations that affect them; one stop is refreshed per call to save the quota.
const board = document.getElementById('board');
const alertsEl = document.getElementById('alerts');
const modesEl = document.getElementById('modes');
const note = document.getElementById('note');
const updated = document.getElementById('updated');

const API = 'https://realtime-api.trafiklab.se/v1';
const MODES = {
  TRAIN: ['Train', '#1a1c1f'],
  METRO: ['Metro', '#0089ca'],
  TRAM: ['Tram', '#3f5800'],
  BUS: ['Bus', '#a3261b'],
  FERRY: ['Ferry', '#00788a'],
};

class Problem extends Error {}

/** { wanted, area, name, departures, alerts, at } per configured stop. */
let stops = [];
const areaCache = new Map();
let turn = 0;
let timer = 0;
const hidden = new Set();

function wall(s) {
  return Date.parse(`${String(s ?? '').slice(0, 19)}Z`);
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}?key={{secrets.TRAFIKLAB_KEY}}`, { cache: 60 });
  if (res.status === 401 || res.status === 403)
    throw new Problem('Trafiklab refused the key — check it in settings.');
  if (res.status === 429) throw new Problem('Trafiklab rate limit reached. Trying again soon.');
  if (res.status === 404)
    throw new Problem('Trafiklab does not know one of the stops. Check the IDs.');
  if (!res.ok) throw new Problem(`Trafiklab answered ${res.status}.`);
  /** @type {any} */
  const json = await res.json();
  return json;
}

async function refreshStop(st) {
  if (!st.area) {
    if (/^\d{5,12}$/.test(st.wanted)) st.area = st.wanted;
    else if (areaCache.has(st.wanted)) st.area = areaCache.get(st.wanted);
    else {
      const found = await get(`/stops/name/${encodeURIComponent(st.wanted)}`);
      const group = Array.isArray(found?.stop_groups) ? found.stop_groups[0] : null;
      if (!group?.id) throw new Problem(`No stop called “${st.wanted}” was found.`);
      st.area = String(group.id);
      areaCache.set(st.wanted, st.area);
    }
  }
  const json = await get(`/departures/${st.area}`);
  const now = Date.now();
  const base = wall(json?.timestamp);
  const list = Array.isArray(json?.stops) ? json.stops : [];
  st.name = String(list[0]?.name ?? st.wanted);
  const alerts = new Map();
  const keep = (a, line) => {
    const t = String(a?.title ?? '').trim();
    if (t && !alerts.has(t))
      alerts.set(t, {
        title: t,
        text: String(a?.text ?? ''),
        type: String(a?.type ?? ''),
        lines: new Set(),
      });
    if (t && line) alerts.get(t).lines.add(line);
  };
  for (const s of list) for (const a of Array.isArray(s?.alerts) ? s.alerts : []) keep(a, '');
  st.departures = (Array.isArray(json?.departures) ? json.departures : [])
    .map((d) => {
      const route = d?.route ?? {};
      const line = String(route.designation ?? route.name ?? '·');
      for (const a of Array.isArray(d?.alerts) ? d.alerts : []) keep(a, line);
      return {
        at: now + (wall(d?.realtime ?? d?.scheduled) - base),
        live: d?.is_realtime === true,
        late: Math.round((Number(d?.delay) || 0) / 60),
        cancelled: d?.canceled === true,
        line,
        mode: String(route.transport_mode ?? 'BUS'),
        dest: String(route.direction ?? route.destination?.name ?? 'Departure'),
        platform: String(
          d?.realtime_platform?.designation ?? d?.scheduled_platform?.designation ?? '',
        ),
        moved: Boolean(
          d?.realtime_platform?.designation &&
          d?.scheduled_platform?.designation &&
          d.realtime_platform.designation !== d.scheduled_platform.designation,
        ),
      };
    })
    .filter((d) => Number.isFinite(d.at))
    .sort((a, b) => a.at - b.at);
  st.alerts = [...alerts.values()];
  st.at = now;
}

async function run(list) {
  try {
    for (const st of list) await refreshStop(st);
    note.textContent = '';
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('Trafiklab call failed:', err?.code ?? err);
      note.textContent = 'Could not reach Trafiklab.';
    }
  }
  render();
}

function loadAll() {
  const raw = Array.isArray(dash.props.stops) ? dash.props.stops : [];
  const wanted = [...new Set(raw.map((s) => String(s ?? '').trim()).filter(Boolean))].slice(0, 3);
  stops = wanted.map(
    (w) =>
      stops.find((s) => s.wanted === w) ?? {
        wanted: w,
        area: '',
        name: w,
        departures: [],
        alerts: [],
        at: 0,
      },
  );
  if (!stops.length) {
    note.textContent = 'Add stop names or Trafiklab area IDs in settings.';
    return;
  }
  return run(stops);
}

/** After the first run, each tick refreshes one stop in turn (each answer covers an hour). */
function tick() {
  if (!stops.length) return loadAll();
  turn = (turn + 1) % stops.length;
  return run([stops[turn]]);
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderBoard() {
  const modes = new Set(stops.flatMap((s) => s.departures.map((d) => d.mode)));
  modesEl.replaceChildren(
    ...[...modes].map((mode) => {
      const b = el('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(!hidden.has(mode)));
      const dot = el('i');
      dot.style.background = (MODES[mode] ?? [])[1] ?? '#1a1c1f';
      b.append(dot, (MODES[mode] ?? [mode.charAt(0) + mode.slice(1).toLowerCase()])[0]);
      b.addEventListener('click', () => {
        if (hidden.has(mode)) hidden.delete(mode);
        else hidden.add(mode);
        render();
      });
      return b;
    }),
  );
  const per = Math.min(15, Math.max(3, Number(dash.props.perStop) || 8));
  board.replaceChildren(
    ...stops.map((s) => {
      const card = el('section', 'card');
      card.append(el('h3', '', s.name));
      const live = s.departures
        .filter((d) => d.at > Date.now() - 30000 && !hidden.has(d.mode))
        .slice(0, per);
      const ul = el('ul');
      for (const d of live) {
        const li = el('li', d.cancelled ? 'row cancelled' : 'row');
        const badge = el('span', 'badge', d.line);
        badge.style.background = (MODES[d.mode] ?? [])[1] ?? '#1a1c1f';
        const where = el('span', 'where', d.dest);
        const bits = [];
        if (d.cancelled) bits.push('Cancelled');
        else if (d.live && d.late > 0) bits.push(`${d.late} min late`);
        if (d.platform) bits.push(`${d.moved ? 'now platform' : 'platform'} ${d.platform}`);
        where.append(
          el('small', d.cancelled || d.late > 0 || d.moved ? 'warn' : '', bits.join(' · ')),
        );
        const times = el('span', 'times');
        const m = Math.floor((d.at - Date.now()) / 60000);
        times.append(el('b', m <= 0 ? 'now' : '', m <= 0 ? 'Now' : `${m} min`));
        li.append(badge, where, times);
        ul.append(li);
      }
      card.append(
        live.length ? ul : el('p', 'empty', s.at ? 'No departures in the next hour.' : 'Loading…'),
      );
      return card;
    }),
  );
}

function renderAlerts() {
  const all = [];
  for (const s of stops)
    for (const a of s.alerts)
      if (!all.some((x) => x.title === a.title)) all.push({ ...a, stop: s.name });
  alertsEl.replaceChildren(
    ...(all.length
      ? all.map((a) => {
          const li = el('li', 'mine');
          const b = el('b');
          b.append(
            el('span', 'tag', a.type ? a.type.charAt(0) + a.type.slice(1).toLowerCase() : 'Notice'),
            a.title,
          );
          li.append(b);
          if (a.text && a.text !== a.title) li.append(el('p', '', a.text));
          const lines = [...a.lines];
          li.append(el('p', '', lines.length ? `${a.stop} · line ${lines.join(', ')}` : a.stop));
          return li;
        })
      : [el('li', 'empty', 'No deviations reported for these stops.')]),
  );
  document.getElementById('alert-count').textContent = all.length ? String(all.length) : '';
}

function render() {
  clearTimeout(timer);
  renderBoard();
  renderAlerts();
  const last = Math.max(0, ...stops.map((s) => s.at));
  updated.textContent = last
    ? `Live · ${new Date(last).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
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
    modesEl.hidden = name !== 'board';
  });

dash.refresh(180, tick);
dash.onProps(loadAll);
