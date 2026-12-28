// Sydney / NSW trip planner (Transport for NSW Trip Planner API, your free key): the next trips
// from A to B with every leg on a timeline, live departures at A, and the alerts for both stops.
const tripRows = document.getElementById('trip-rows');
const rowsEl = document.getElementById('rows');
const alertsEl = document.getElementById('alerts');
const note = document.getElementById('note');
const updated = document.getElementById('updated');

const API = 'https://api.transport.nsw.gov.au/v1/tp';
const HEADERS = { Authorization: 'apikey {{secrets.TFNSW_KEY}}' };
const COLORS = {
  1: '#f6891f',
  2: '#168388',
  4: '#be1622',
  5: '#00b5ef',
  7: '#732a82',
  9: '#5ab031',
  11: '#00b5ef',
};
const BASE = { outputFormat: 'rapidJSON', coordOutputFormat: 'EPSG:4326', version: '10.2.1.42' };

class Problem extends Error {}

let journeys = [];
let departures = [];
let alerts = [];
let fetchedAt = 0;
let tripAt = 0;
let alertAt = 0;
let timer = 0;

function id(value) {
  const v = String(value ?? '').trim();
  return /^\w{3,20}$/.test(v) ? v : '';
}

async function get(path, params, cache) {
  const q = new URLSearchParams({ ...BASE, ...params });
  const res = await dash.fetch(`${API}/${path}?${q}`, { headers: HEADERS, cache });
  if (res.status === 401 || res.status === 403)
    throw new Problem('Transport for NSW refused the key — check it in settings.');
  if (res.status === 429)
    throw new Problem('Transport for NSW rate limit reached. Trying again soon.');
  if (!res.ok) throw new Problem(`Transport for NSW answered ${res.status}.`);
  /** @type {any} */
  const json = await res.json();
  return json;
}

function moment(planned, estimated) {
  const p = Date.parse(String(planned ?? ''));
  const e = Date.parse(String(estimated ?? ''));
  return {
    planned: p,
    at: Number.isFinite(e) ? e : p,
    late: Number.isFinite(e) ? Math.round((e - p) / 60000) : 0,
  };
}

function plain(html) {
  // Parsed into a detached document only to read its text; a space keeps paragraphs apart.
  const spaced = String(html ?? '').replace(/<(\/p|\/div|\/li|br)\b/gi, ' <$1');
  const doc = new DOMParser().parseFromString(spaced, 'text/html');
  return (doc.body?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

async function load() {
  const from = id(dash.props.from);
  const to = id(dash.props.to);
  if (!from) {
    note.textContent = 'Enter a TfNSW stop ID (such as 200060) in settings.';
    return;
  }
  try {
    const dm = await get(
      'departure_mon',
      {
        mode: 'direct',
        type_dm: 'stop',
        name_dm: from,
        depArrMacro: 'dep',
        departureMonitorMacro: 'true',
        TfNSWDM: 'true',
      },
      60,
    );
    const loc = (Array.isArray(dm?.locations) ? dm.locations : [])[0];
    document.getElementById('board-title').textContent =
      `Departures from ${loc?.disassembledName ?? loc?.name ?? from}`;
    departures = (Array.isArray(dm?.stopEvents) ? dm.stopEvents : [])
      .map((e) => {
        const t = e?.transportation ?? {};
        return {
          ...moment(e?.departureTimePlanned, e?.departureTimeEstimated),
          live: Boolean(e?.departureTimeEstimated),
          cls: Number(t.product?.class),
          line: String(t.disassembledName ?? t.number ?? '·'),
          dest: String(t.destination?.name ?? 'Departure'),
          platform: String(e?.location?.disassembledName ?? ''),
          cancelled: e?.isCancelled === true,
        };
      })
      .filter((d) => Number.isFinite(d.at))
      .sort((a, b) => a.at - b.at);
    fetchedAt = Date.now();
    note.textContent = '';
    if (to && to !== from && fetchedAt - tripAt > 9 * 60000) {
      tripAt = fetchedAt;
      const trip = await get(
        'trip',
        {
          depArrMacro: 'dep',
          type_origin: 'any',
          name_origin: from,
          type_destination: 'any',
          name_destination: to,
          calcNumberOfTrips: '6',
          TfNSWTR: 'true',
        },
        120,
      );
      journeys = (Array.isArray(trip?.journeys) ? trip.journeys : []).map((j) => {
        const legs = Array.isArray(j?.legs) ? j.legs : [];
        const first = legs[0] ?? {};
        const last = legs[legs.length - 1] ?? {};
        return {
          dep: moment(first.origin?.departureTimePlanned, first.origin?.departureTimeEstimated),
          arr: moment(last.destination?.arrivalTimePlanned, last.destination?.arrivalTimeEstimated),
          from: String(first.origin?.disassembledName ?? first.origin?.name ?? from),
          to: String(last.destination?.disassembledName ?? last.destination?.name ?? to),
          legs: legs.map((l) => {
            const cls = Number(l?.transportation?.product?.class);
            const walk = cls === 99 || cls === 100 || !l?.transportation?.disassembledName;
            return {
              walk,
              cls,
              label: walk ? 'Walk' : String(l.transportation.disassembledName),
              from: moment(l?.origin?.departureTimePlanned, l?.origin?.departureTimeEstimated).at,
              to: moment(l?.destination?.arrivalTimePlanned, l?.destination?.arrivalTimeEstimated)
                .at,
            };
          }),
        };
      });
      document.getElementById('trip-title').textContent = journeys[0]
        ? `${journeys[0].from} → ${journeys[0].to}`
        : `${from} → ${to}`;
    }
    if (fetchedAt - alertAt > 29 * 60000) {
      alertAt = fetchedAt;
      const found = new Map();
      for (const stop of [...new Set([from, to].filter(Boolean))]) {
        const info = await get(
          'add_info',
          { filterPublicationStatus: 'current', itdLPxx_selStop: stop },
          300,
        );
        for (const a of Array.isArray(info?.infos?.current) ? info.infos.current : []) {
          const key = String(a?.id ?? a?.subtitle ?? '');
          if (!key || found.has(key)) continue;
          found.set(key, {
            title: String(a?.subtitle ?? a?.urlText ?? 'Alert'),
            text: plain(a?.content).slice(0, 400),
            priority: String(a?.priority ?? 'normal'),
            lines: (Array.isArray(a?.affected?.lines) ? a.affected.lines : [])
              .map((l) => String(l?.disassembledName ?? l?.number ?? ''))
              .filter(Boolean)
              .slice(0, 6),
          });
        }
      }
      alerts = [...found.values()].sort(
        (a, b) => Number(b.priority !== 'normal') - Number(a.priority !== 'normal'),
      );
    }
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('TfNSW call failed:', err?.code ?? err);
      note.textContent = 'Could not reach Transport for NSW.';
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

function hhmm(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function badge(label, cls) {
  const b = el('span', 'badge', label);
  if (label === 'Walk') {
    b.style.background = '#c9f24d';
    b.style.color = '#1a1c1f';
  } else b.style.background = COLORS[cls] ?? '#1a1c1f';
  return b;
}

function renderTrips() {
  if (!id(dash.props.to)) {
    document.getElementById('trip-title').textContent = 'Add a destination stop ID in settings.';
    tripRows.replaceChildren();
    return;
  }
  const live = journeys.filter((j) => j.dep.at > Date.now() - 60000);
  tripRows.replaceChildren(
    ...live.map((j) => {
      const li = el('li', 'row');
      const rides = j.legs.filter((l) => !l.walk).length;
      const lead = el('span', 'badge', rides > 1 ? `${rides - 1}×` : 'Direct');
      if (rides <= 1) {
        lead.style.background = '#c9f24d';
        lead.style.color = '#1a1c1f';
      }
      const mins = Math.round((j.arr.at - j.dep.at) / 60000);
      const where = el('span', 'where', `${hhmm(j.dep.at)} → ${hhmm(j.arr.at)} · ${mins} min`);
      if (j.dep.late > 0) where.append(el('small', 'warn', `leaves ${j.dep.late} min late`));
      const legs = el('span', 'legs');
      const bar = el('span', 'bar');
      bar.setAttribute('aria-hidden', 'true');
      const total = Math.max(1, j.arr.at - j.dep.at);
      for (const l of j.legs) {
        legs.append(badge(l.label, l.cls));
        const seg = el('i', l.walk ? 'walk' : '');
        seg.style.left = `${Math.max(0, ((l.from - j.dep.at) / total) * 100)}%`;
        seg.style.width = `${Math.max(2, ((l.to - l.from) / total) * 100)}%`;
        bar.append(seg);
      }
      where.append(legs, bar);
      const times = el('span', 'times');
      const m = Math.floor((j.dep.at - Date.now()) / 60000);
      times.append(el('b', m <= 0 ? 'now' : '', m <= 0 ? 'Now' : `${m} min`));
      li.append(lead, where, times);
      return li;
    }),
  );
  if (!live.length && tripAt) tripRows.append(el('li', 'empty', 'No trips found right now.'));
}

function renderBoard() {
  const live = departures.filter((d) => d.at > Date.now() - 30000).slice(0, 20);
  rowsEl.replaceChildren(
    ...live.map((d) => {
      const li = el('li', d.cancelled ? 'row cancelled' : 'row');
      const where = el('span', 'where', d.dest);
      const bits = [];
      if (d.cancelled) bits.push('Cancelled');
      else if (d.live && d.late > 0) bits.push(`${d.late} min late`);
      if (d.platform) bits.push(d.platform);
      where.append(el('small', d.cancelled || d.late > 0 ? 'warn' : '', bits.join(' · ')));
      const times = el('span', 'times');
      const m = Math.floor((d.at - Date.now()) / 60000);
      times.append(el('b', m <= 0 ? 'now' : '', m <= 0 ? 'Now' : `${m} min`));
      times.append(el('small', 'track', hhmm(d.planned)));
      li.append(badge(d.line, d.cls), where, times);
      return li;
    }),
  );
  if (!live.length && fetchedAt) rowsEl.append(el('li', 'empty', 'No departures coming up.'));
}

function renderAlerts() {
  alertsEl.replaceChildren(
    ...(alerts.length
      ? alerts.map((a) => {
          const li = el('li', a.priority !== 'normal' ? 'mine' : '');
          const b = el('b');
          b.append(
            el(
              'span',
              a.priority === 'veryHigh' || a.priority === 'high' ? 'tag severe' : 'tag',
              a.lines.join(' ') || 'Alert',
            ),
            a.title,
          );
          li.append(b);
          if (a.text) li.append(el('p', '', a.text));
          return li;
        })
      : [el('li', 'empty', 'No current alerts for these stops.')]),
  );
  document.getElementById('alert-count').textContent = alerts.length ? String(alerts.length) : '';
}

function render() {
  clearTimeout(timer);
  renderTrips();
  renderBoard();
  renderAlerts();
  updated.textContent = fetchedAt ? `Live · ${hhmm(fetchedAt)}` : '';
  timer = setTimeout(render, 15000);
}

for (const tab of document.querySelectorAll('[role="tab"]'))
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('[role="tab"]'))
      t.setAttribute('aria-selected', String(t === tab));
    for (const view of document.querySelectorAll('.view'))
      /** @type {HTMLElement} */ (view).hidden = view.id !== tab.getAttribute('data-tab');
  });

dash.refresh(180, load);
dash.onProps(() => {
  tripAt = 0;
  alertAt = 0;
  load();
});
