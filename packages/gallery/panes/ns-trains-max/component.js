// NS travel board (your free NS API key): departures from your station, the next trips to a
// chosen destination with transfers, crowding and punctuality, and the active disruptions.
const rowsEl = document.getElementById('rows');
const tripRows = document.getElementById('trip-rows');
const disEl = document.getElementById('disruptions');
const note = document.getElementById('note');
const updated = document.getElementById('updated');

const API = 'https://gateway.apiportal.ns.nl/reisinformatie-api/api';
const HEADERS = { 'Ocp-Apim-Subscription-Key': '{{secrets.NS_KEY}}' };
const CROWD = { LOW: 'Quiet', MEDIUM: 'Busy', HIGH: 'Very busy' };

/** NS sends offsets as +0100; some browsers only read +01:00. */
function parse(s) {
  return Date.parse(String(s ?? '').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
}

class Problem extends Error {}

let departures = [];
let trips = [];
let disruptions = [];
let fetchedAt = 0;
let tripAt = 0;
let disAt = 0;
let timer = 0;

function code(value) {
  const c = String(value ?? '').trim();
  return /^[A-Za-z0-9]{1,8}$/.test(c) ? c.toUpperCase() : '';
}

function hhmm(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache });
  if (res.status === 401 || res.status === 403)
    throw new Problem('NS refused the key — check it in settings.');
  if (res.status === 429) throw new Problem('NS rate limit reached. Trying again soon.');
  if (!res.ok) throw new Problem(`NS answered ${res.status}. Check the station codes.`);
  /** @type {any} */
  const json = await res.json();
  return json;
}

function time(stop, kind) {
  const planned = parse(stop?.[`planned${kind}DateTime`] ?? '');
  const actual = parse(stop?.[`actual${kind}DateTime`] ?? '') || planned;
  return { planned, actual, delay: Math.round((actual - planned) / 60000) };
}

async function load() {
  const from = code(dash.props.station);
  const to = code(dash.props.to);
  if (!from) {
    note.textContent = 'Enter an NS station code (such as UT) in settings.';
    return;
  }
  try {
    const dep = await get(`/v2/departures?station=${from}&maxJourneys=30`, 60);
    departures = (Array.isArray(dep?.payload?.departures) ? dep.payload.departures : [])
      .map((d) => ({
        ...time(d, ''),
        kind: String(d?.product?.shortCategoryName ?? d?.trainCategory ?? ''),
        via: (Array.isArray(d?.routeStations) ? d.routeStations : [])
          .slice(0, 3)
          .map((s) => String(s?.mediumName ?? ''))
          .filter(Boolean)
          .join(', '),
        dest: String(d?.direction ?? 'Train'),
        track: String(d?.actualTrack ?? d?.plannedTrack ?? ''),
        moved: Boolean(d?.actualTrack && d?.plannedTrack && d.actualTrack !== d.plannedTrack),
        cancelled: d?.cancelled === true,
        message: String((Array.isArray(d?.messages) ? d.messages : [])[0]?.message ?? ''),
      }))
      .filter((d) => Number.isFinite(d.planned));
    fetchedAt = Date.now();
    note.textContent = '';
    if (to && to !== from && fetchedAt - tripAt > 9 * 60000) {
      tripAt = fetchedAt;
      const t = await get(`/v3/trips?fromStation=${from}&toStation=${to}`, 120);
      trips = (Array.isArray(t?.trips) ? t.trips : []).map((trip) => {
        const legs = Array.isArray(trip?.legs) ? trip.legs : [];
        const first = legs[0] ?? {};
        const last = legs[legs.length - 1] ?? {};
        return {
          dep: time(first.origin, ''),
          arr: time(last.destination, ''),
          track: String(first.origin?.actualTrack ?? first.origin?.plannedTrack ?? ''),
          minutes: Number(trip?.actualDurationInMinutes ?? trip?.plannedDurationInMinutes) || 0,
          transfers: Number(trip?.transfers) || 0,
          status: String(trip?.status ?? 'NORMAL'),
          crowd: CROWD[trip?.crowdForecast] ?? '',
          punctual: Number(trip?.punctuality),
          legs: legs.map((l) => ({
            kind: String(l?.product?.shortCategoryName ?? l?.product?.categoryCode ?? 'Walk'),
            cancelled: l?.cancelled === true,
            dep: time(l?.origin, ''),
            arr: time(l?.destination, ''),
          })),
          from: String(first.origin?.name ?? from),
          to: String(last.destination?.name ?? to),
        };
      });
    }
    if (fetchedAt - disAt > 14 * 60000) {
      disAt = fetchedAt;
      const d = await get('/v3/disruptions?isActive=true', 300);
      disruptions = (Array.isArray(d) ? d : []).map((x) => {
        const span = (Array.isArray(x?.timespans) ? x.timespans : [])[0] ?? {};
        const codes = [];
        for (const sec of Array.isArray(x?.publicationSections) ? x.publicationSections : [])
          for (const st of Array.isArray(sec?.section?.stations) ? sec.section.stations : [])
            codes.push(String(st?.stationCode ?? ''));
        return {
          type: String(x?.type ?? 'DISRUPTION'),
          title: String(x?.title ?? 'Disruption'),
          text: String(span?.situation?.label ?? x?.description ?? ''),
          cause: String(span?.cause?.label ?? ''),
          until: String(x?.expectedDuration?.description ?? ''),
          extra: String(x?.summaryAdditionalTravelTime?.label ?? ''),
          codes,
        };
      });
    }
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('NS call failed:', err?.code ?? err);
      note.textContent = 'Could not reach NS.';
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

function clock(t, cancelled) {
  const times = el('span', 'times');
  times.append(el('b', '', hhmm(t.planned)));
  if (t.delay > 0 && !cancelled) times.append(el('span', 'late', ` +${t.delay}`));
  return times;
}

function renderBoard() {
  const from = code(dash.props.station);
  document.getElementById('title').textContent = `Departures from ${trips[0]?.from ?? from}`;
  const live = departures.filter((d) => d.actual > Date.now() - 30000).slice(0, 20);
  rowsEl.replaceChildren(
    ...live.map((d) => {
      const li = el('li', d.cancelled ? 'row cancelled' : 'row');
      const badge = el('span', 'badge', d.kind || 'NS');
      if (d.kind === 'SPR') badge.style.background = '#555d6a';
      const where = el('span', 'where', d.dest);
      const small = el(
        'small',
        d.cancelled || d.message ? 'warn' : '',
        d.cancelled ? 'Cancelled' : d.message || (d.via ? `via ${d.via}` : ''),
      );
      where.append(small);
      const times = clock(d, d.cancelled);
      times.append(
        el('small', d.moved ? 'track moved' : 'track', d.track ? `Track ${d.track}` : ''),
      );
      li.append(badge, where, times);
      return li;
    }),
  );
  if (!live.length && fetchedAt)
    rowsEl.append(el('li', 'empty', 'No departures in the next hour.'));
}

function renderTrips() {
  const to = code(dash.props.to);
  const head = document.getElementById('trip-title');
  if (!to) {
    head.textContent = 'Add a destination station in settings.';
    tripRows.replaceChildren();
    return;
  }
  head.textContent = trips[0]
    ? `${trips[0].from} → ${trips[0].to}`
    : `${code(dash.props.station)} → ${to}`;
  const live = trips.filter((t) => t.dep.actual > Date.now() - 60000);
  tripRows.replaceChildren(
    ...live.map((t) => {
      const li = el('li', t.status === 'CANCELLED' ? 'row cancelled' : 'row');
      const badge = el('span', 'badge', t.transfers ? `${t.transfers}×` : 'Direct');
      if (!t.transfers) {
        badge.style.background = '#c9f24d';
        badge.style.color = '#1a1c1f';
      }
      const where = el(
        'span',
        'where',
        `${hhmm(t.dep.planned)} → ${hhmm(t.arr.planned)} · ${t.minutes} min`,
      );
      const bits = [];
      if (t.track) bits.push(`track ${t.track}`);
      if (t.crowd) bits.push(t.crowd);
      if (Number.isFinite(t.punctual)) bits.push(`${Math.round(t.punctual)}% on time`);
      if (t.status !== 'NORMAL') bits.unshift(t.status.charAt(0) + t.status.slice(1).toLowerCase());
      where.append(el('small', t.status !== 'NORMAL' ? 'warn' : '', bits.join(' · ')));
      const legs = el('span', 'legs');
      const total = Math.max(1, t.arr.actual - t.dep.actual);
      const bar = el('span', 'bar');
      bar.setAttribute('aria-hidden', 'true');
      for (const l of t.legs) {
        legs.append(el('span', l.cancelled ? 'badge cancelled' : 'badge', l.kind));
        const seg = el('i', l.kind === 'Walk' ? 'walk' : '');
        seg.style.left = `${((l.dep.actual - t.dep.actual) / total) * 100}%`;
        seg.style.width = `${Math.max(2, ((l.arr.actual - l.dep.actual) / total) * 100)}%`;
        bar.append(seg);
      }
      where.append(legs, bar);
      const times = el('span', 'times');
      times.append(
        el('b', '', `${Math.max(0, Math.floor((t.dep.actual - Date.now()) / 60000))} min`),
      );
      if (t.dep.delay > 0) times.append(el('span', 'late', ` +${t.dep.delay}`));
      li.append(badge, where, times);
      return li;
    }),
  );
  if (!live.length && tripAt) tripRows.append(el('li', 'empty', 'No trips found right now.'));
}

function renderDisruptions() {
  const from = code(dash.props.station);
  const to = code(dash.props.to);
  const mine = (d) => d.codes.includes(from) || (to && d.codes.includes(to));
  const sorted = disruptions.slice().sort((a, b) => Number(mine(b)) - Number(mine(a)));
  disEl.replaceChildren(
    ...(sorted.length
      ? sorted.map((d) => {
          const li = el('li', mine(d) ? 'mine' : '');
          const b = el('b');
          const tag =
            d.type === 'CALAMITY' ? 'Calamity' : d.type === 'MAINTENANCE' ? 'Works' : 'Disruption';
          b.append(el('span', d.type === 'CALAMITY' ? 'tag severe' : 'tag', tag), d.title);
          li.append(
            b,
            el('p', '', [d.text, d.cause && `Cause: ${d.cause}.`].filter(Boolean).join(' ')),
          );
          const more = [d.extra, d.until].filter(Boolean).join(' · ');
          if (more) li.append(el('p', '', more));
          return li;
        })
      : [el('li', 'empty', 'No disruptions on the Dutch rail network right now.')]),
  );
  const n = sorted.filter(mine).length;
  document.getElementById('dis-count').textContent = n ? String(n) : '';
}

function render() {
  clearTimeout(timer);
  renderBoard();
  renderTrips();
  renderDisruptions();
  updated.textContent = fetchedAt ? `Live · ${hhmm(fetchedAt)}` : '';
  timer = setTimeout(render, 30000);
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
  disAt = 0;
  load();
});
