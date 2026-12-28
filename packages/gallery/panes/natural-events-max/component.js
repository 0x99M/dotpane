// Shows NASA EONET's open natural events and those closed in the past 30 days on a world map,
// with category chips and counts, a linked list and a detail view. Keyless; every 30 minutes.
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86400000;
const dots = document.getElementById('dots');
const mark = document.getElementById('mark');
const map = document.getElementById('map');
const list = document.getElementById('list');
const chips = document.getElementById('chips');
const summary = document.getElementById('summary');
const detail = document.getElementById('detail');

/** EONET category id → short badge. Titles come from the API. */
const BADGE = {
  wildfires: 'WF',
  severeStorms: 'ST',
  volcanoes: 'VO',
  seaLakeIce: 'IC',
  floods: 'FL',
  earthquakes: 'EQ',
  drought: 'DR',
  dustHaze: 'DH',
  landslides: 'LS',
  manmade: 'MM',
  snow: 'SN',
  tempExtremes: 'TE',
  waterColor: 'WC',
};

let view = { tab: 'open', category: 'all' };
const data = { open: null, closed: null };
let shown = [];
let selected = '';
let problem = '';

function svg(name, attrs) {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} d ago`;
}

function day(time) {
  return new Date(time).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
}

function size(value, unit) {
  const n = Number(value);
  if (value === null || !Number.isFinite(n) || typeof unit !== 'string' || unit === '') return '';
  return `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })} ${unit.replace('^2', '²')}`;
}

/** A point for any EONET geometry: the point itself, or the average of a polygon's outer ring. */
function where(g) {
  const c = g?.coordinates;
  if (g?.type === 'Point' && Array.isArray(c)) return [Number(c[0]), Number(c[1])];
  if (g?.type === 'Polygon' && Array.isArray(c?.[0])) {
    const ring = c[0].slice(0, -1);
    if (ring.length === 0) return [NaN, NaN];
    const sum = ring.reduce((a, p) => [a[0] + Number(p[0]), a[1] + Number(p[1])], [0, 0]);
    return [sum[0] / ring.length, sum[1] / ring.length];
  }
  return [NaN, NaN];
}

function events(json) {
  const raw = Array.isArray(json?.events) ? json.events : [];
  return raw
    .map((e) => {
      const geometry = (Array.isArray(e?.geometry) ? e.geometry : [])
        .map((g) => ({
          time: Date.parse(String(g?.date ?? '')),
          size: size(g?.magnitudeValue, g?.magnitudeUnit),
          value: g?.magnitudeValue === null ? NaN : Number(g?.magnitudeValue),
          at: where(g),
          polygon: g?.type === 'Polygon',
        }))
        .filter((g) => Number.isFinite(g.time))
        .sort((a, b) => a.time - b.time);
      const first = geometry[0];
      const last = geometry[geometry.length - 1];
      const cat = e?.categories?.[0] ?? {};
      const closed = e?.closed ? Date.parse(String(e.closed)) : NaN;
      return {
        id: String(e?.id ?? ''),
        title: String(e?.title ?? 'Unnamed event'),
        category: String(cat.id ?? 'other'),
        categoryTitle: String(cat.title ?? 'Other'),
        first: first?.time ?? NaN,
        time: last?.time ?? NaN,
        size: last?.size ?? '',
        lon: last?.at[0] ?? NaN,
        lat: last?.at[1] ?? NaN,
        polygon: last?.polygon ?? false,
        history: geometry.filter((g) => Number.isFinite(g.value)),
        points: geometry.length,
        closed,
        sources: (Array.isArray(e?.sources) ? e.sources : [])
          .map((s) => ({ id: String(s?.id ?? ''), url: String(s?.url ?? '') }))
          .filter((s) => s.id),
      };
    })
    .filter((e) => e.id && Number.isFinite(e.time))
    .sort((a, b) => b.time - a.time);
}

function days() {
  const n = Number(dash.props.days);
  return Number.isFinite(n) ? Math.round(Math.max(7, Math.min(120, n))) : 60;
}

async function get(tab) {
  const q =
    tab === 'open'
      ? new URLSearchParams({ status: 'open', days: String(days()), limit: '200' })
      : new URLSearchParams({ status: 'closed', days: '30', limit: '80' });
  try {
    const res = await dash.fetch(`https://eonet.gsfc.nasa.gov/api/v3/events?${q}`, {
      cache: 1800,
    });
    if (!res.ok) {
      problem =
        res.status === 429
          ? 'EONET is busy right now. Trying again in 30 minutes.'
          : `EONET answered ${res.status}. Trying again in 30 minutes.`;
      return;
    }
    data[tab] = events(await res.json());
  } catch (err) {
    dash.log('EONET call failed:', err?.code ?? err);
    problem = 'Could not reach NASA EONET.';
  }
}

async function load() {
  problem = '';
  await Promise.all([get('open'), get('closed')]);
  render();
}

function render() {
  const all = data[view.tab];
  document.getElementById('n-open').textContent = data.open ? String(data.open.length) : '';
  document.getElementById('n-closed').textContent = data.closed ? String(data.closed.length) : '';
  if (all === null) {
    summary.textContent = problem || 'Loading events…';
    chips.replaceChildren();
    list.replaceChildren();
    dots.replaceChildren();
    detail.replaceChildren();
    return;
  }
  drawChips(all);
  shown = view.category === 'all' ? all : all.filter((e) => e.category === view.category);
  const label = view.tab === 'open' ? 'open' : 'closed in the past 30 days';
  summary.textContent =
    problem ||
    (shown.length === 0
      ? `No events ${label}.`
      : `${shown.length} ${shown.length === 1 ? 'event' : 'events'} ${label}`);
  map.setAttribute('aria-label', `World map with ${shown.length} natural events`);
  drawDots();
  drawList();
  if (!shown.some((e) => e.id === selected)) selected = shown[0]?.id ?? '';
  select(selected, false);
}

function drawChips(all) {
  const counts = new Map();
  for (const e of all) {
    const c = counts.get(e.category) ?? { title: e.categoryTitle, n: 0 };
    c.n += 1;
    counts.set(e.category, c);
  }
  if (view.category !== 'all' && !counts.has(view.category)) view.category = 'all';
  const entries = [['all', { title: 'All', n: all.length }], ...counts.entries()].sort((a, b) =>
    a[0] === 'all' ? -1 : b[0] === 'all' ? 1 : b[1].n - a[1].n,
  );
  chips.replaceChildren(
    ...entries.map(([id, c]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(id === view.category));
      const n = document.createElement('span');
      n.textContent = String(c.n);
      b.append(`${c.title} `, n);
      b.addEventListener('click', () => change({ category: id }));
      return b;
    }),
  );
}

function fresh(e) {
  return view.tab === 'open' && Date.now() - e.time < DAY;
}

function drawDots() {
  const placed = shown.filter((e) => Number.isFinite(e.lat) && Number.isFinite(e.lon));
  dots.replaceChildren(
    ...[...placed].reverse().map((e) => {
      const dot = svg('circle', {
        class: fresh(e) ? 'dot fresh' : 'dot',
        cx: (e.lon + 180).toFixed(2),
        cy: (90 - e.lat).toFixed(2),
        r: 2.4,
        'data-id': e.id,
      });
      const t = svg('title', {});
      t.textContent = e.title;
      dot.append(t);
      dot.addEventListener('click', () => select(e.id, true));
      return dot;
    }),
  );
}

function drawList() {
  list.replaceChildren(
    ...shown.map((e) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.id = e.id;
      button.innerHTML =
        '<span class="badge"></span><span class="name"></span><span class="meta"></span>';
      const [badge, name, meta] = button.children;
      badge.textContent = BADGE[e.category] ?? '··';
      badge.classList.toggle('fresh', fresh(e));
      name.textContent = e.title;
      const when = Number.isFinite(e.closed) ? `closed ${ago(e.closed)}` : `seen ${ago(e.time)}`;
      meta.textContent = [e.size, when].filter(Boolean).join(' · ');
      button.addEventListener('click', () => select(e.id, false));
      li.append(button);
      return li;
    }),
  );
}

function row(term, value) {
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = term;
  dd.textContent = value;
  detail.append(dt, dd);
}

function coords(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return 'Not given';
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(3)}° ${ns}, ${Math.abs(lon).toFixed(3)}° ${ew}`;
}

function select(id, scroll) {
  selected = id;
  for (const b of list.querySelectorAll('button')) b.classList.toggle('on', b.dataset.id === id);
  mark.replaceChildren();
  detail.replaceChildren();
  const e = shown.find((x) => x.id === id);
  if (e === undefined) return;
  if (Number.isFinite(e.lat) && Number.isFinite(e.lon))
    mark.append(svg('circle', { class: 'ring', cx: e.lon + 180, cy: 90 - e.lat, r: 4.5 }));
  const head = document.createElement('dt');
  head.className = 'head';
  head.textContent = e.title;
  detail.append(head);
  row('Category', e.categoryTitle);
  row(e.polygon ? 'Area centre' : 'Position', coords(e.lat, e.lon));
  row('First seen', `${day(e.first)} UTC`);
  row('Last seen', `${day(e.time)} UTC`);
  if (Number.isFinite(e.closed)) row('Closed', `${day(e.closed)} UTC`);
  if (e.history.length > 1) {
    const a = e.history[0];
    const b = e.history[e.history.length - 1];
    row('Size', `${a.size} → ${b.size} over ${e.history.length} reports`);
  } else if (e.size) {
    row('Size', e.size);
  }
  row('Reports', String(e.points));
  for (const s of e.sources) row(s.id, s.url || 'No link');
  if (scroll) list.querySelector('button.on')?.scrollIntoView?.({ block: 'nearest' });
}

function buttons(selector) {
  return /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll(selector));
}

function change(next) {
  view = { ...view, ...next };
  if (next.tab !== undefined) view.category = 'all';
  for (const b of buttons('[data-tab]'))
    b.setAttribute('aria-pressed', String(b.dataset.tab === view.tab));
  render();
  dash.storage.set('view', view).catch((err) => dash.log('could not save view:', err?.code ?? err));
}

for (const b of buttons('[data-tab]'))
  b.addEventListener('click', () => change({ tab: b.dataset.tab }));

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('view');
    if (saved && typeof saved === 'object') {
      if (saved.tab === 'open' || saved.tab === 'closed') view.tab = saved.tab;
      if (typeof saved.category === 'string' && saved.category.length < 40)
        view.category = saved.category;
    }
  } catch (err) {
    dash.log('could not read view:', err?.code ?? err);
  }
  for (const b of buttons('[data-tab]'))
    b.setAttribute('aria-pressed', String(b.dataset.tab === view.tab));
  render();
  dash.refresh(1800, load);
}

dash.onProps(() => {
  data.open = null;
  void get('open').then(render);
});
void start();
