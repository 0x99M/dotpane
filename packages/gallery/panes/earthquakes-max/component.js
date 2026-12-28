// Draws the past week's earthquakes (USGS, magnitude 2.5+) on a world map with a linked list,
// filters by size and time, and a "near" mode that asks the USGS event search around a place.
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86400000;
const map = document.getElementById('map');
const dots = document.getElementById('dots');
const area = document.getElementById('area');
const mark = document.getElementById('mark');
const list = document.getElementById('list');
const summary = document.getElementById('summary');
const detail = document.getElementById('detail');

let view = { mode: 'world', min: 2.5, range: 'week' };
const data = { world: null, near: null };
let shown = [];
let selected = '';

function svg(name, attrs) {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function place() {
  return {
    name: String(dash.props.placeName ?? '').trim() || 'your place',
    lat: Math.max(-90, Math.min(90, num(dash.props.latitude, 35.6762))),
    lon: Math.max(-180, Math.min(180, num(dash.props.longitude, 139.6503))),
    radius: Math.max(50, Math.min(2000, num(dash.props.radiusKm, 500))),
  };
}

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function km(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
}

function quakes(json) {
  const features = Array.isArray(json?.features) ? json.features : [];
  return features
    .map((f) => ({
      id: String(f?.id ?? ''),
      mag: Number(f?.properties?.mag),
      place: String(f?.properties?.place ?? f?.properties?.title ?? 'Unknown place'),
      time: Number(f?.properties?.time),
      tsunami: f?.properties?.tsunami === 1,
      felt: Number(f?.properties?.felt),
      alert: typeof f?.properties?.alert === 'string' ? f.properties.alert : '',
      lon: Number(f?.geometry?.coordinates?.[0]),
      lat: Number(f?.geometry?.coordinates?.[1]),
      depth: Number(f?.geometry?.coordinates?.[2]),
    }))
    .filter((q) => q.id && [q.mag, q.time, q.lat, q.lon].every(Number.isFinite))
    .sort((a, b) => b.time - a.time);
}

function url() {
  if (view.mode === 'world')
    return 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson';
  const p = place();
  // Rounded to the hour so the server-side cache can answer repeated calls.
  const start = new Date(Math.floor(Date.now() / 3600000) * 3600000 - 7 * DAY);
  const q = new URLSearchParams({
    format: 'geojson',
    latitude: p.lat.toFixed(3),
    longitude: p.lon.toFixed(3),
    maxradiuskm: String(Math.round(p.radius)),
    starttime: start.toISOString().slice(0, 19),
    minmagnitude: '2.5',
    orderby: 'time',
    limit: '200',
  });
  return `https://earthquake.usgs.gov/fdsnws/event/1/query?${q}`;
}

async function load() {
  const mode = view.mode;
  try {
    const res = await dash.fetch(url(), { cache: mode === 'world' ? 300 : 600 });
    if (!res.ok) {
      summary.textContent = `USGS answered ${res.status}. Trying again in 10 minutes.`;
      return;
    }
    data[mode] = quakes(await res.json());
  } catch (err) {
    dash.log('USGS call failed:', err?.code ?? err);
    if (data[mode] === null) summary.textContent = 'Could not reach USGS.';
  }
  render();
}

/** The map window: the whole world, or a box around the place in near mode. */
function frame() {
  if (view.mode === 'world') return { x: 0, y: 0, w: 360, h: 180, k: 1 };
  const p = place();
  const dLat = p.radius / 111.2;
  const dLon = p.radius / (111.2 * Math.max(0.2, Math.cos((p.lat * Math.PI) / 180)));
  // The 110m land outline is coarse, so never zoom in closer than 70° of longitude.
  const w = Math.min(360, Math.max(70, dLon * 2.4, dLat * 4.8));
  return { x: p.lon + 180 - w / 2, y: 90 - p.lat - w / 4, w, h: w / 2, k: w / 360 };
}

function render() {
  const p = place();
  const all = data[view.mode];
  document.getElementById('near-button').textContent = `Near ${p.name}`;
  const f = frame();
  map.setAttribute('viewBox', `${f.x} ${f.y} ${f.w} ${f.h}`);
  area.replaceChildren();
  mark.replaceChildren();
  if (view.mode === 'near') {
    const cx = p.lon + 180;
    const cy = 90 - p.lat;
    const ry = p.radius / 111.2;
    const rx = ry / Math.max(0.2, Math.cos((p.lat * Math.PI) / 180));
    area.append(svg('ellipse', { class: 'area', cx, cy, rx, ry }));
    mark.append(svg('circle', { class: 'here', cx, cy, r: 2.2 * f.k }));
  }
  if (all === null) {
    dots.replaceChildren();
    list.replaceChildren();
    summary.textContent = 'Loading earthquakes…';
    return;
  }
  const since = view.range === 'day' ? Date.now() - DAY : -Infinity;
  shown = all.filter((q) => q.mag >= view.min && q.time >= since);
  const where = view.mode === 'world' ? 'worldwide' : `within ${Math.round(p.radius)} km`;
  if (shown.length === 0) {
    summary.textContent = `No quakes of ${view.min}+ ${where} in the past ${view.range}.`;
  } else {
    const top = shown.reduce((a, b) => (b.mag > a.mag ? b : a));
    summary.textContent = `${shown.length} ${shown.length === 1 ? 'quake' : 'quakes'} ${where} · strongest M${top.mag.toFixed(1)}`;
  }
  map.setAttribute(
    'aria-label',
    `${view.mode === 'world' ? 'World map' : `Map around ${p.name}`} with ${shown.length} earthquakes`,
  );
  drawDots(f, p);
  drawList(p);
  if (!shown.some((q) => q.id === selected))
    selected = shown.length > 0 ? shown.reduce((a, b) => (b.mag > a.mag ? b : a)).id : '';
  select(selected, false);
}

function drawDots(f, p) {
  const cx = p.lon + 180;
  const sorted = [...shown].sort((a, b) => a.mag - b.mag);
  dots.replaceChildren(
    ...sorted.map((q) => {
      let x = q.lon + 180;
      // In near mode, keep quakes across the date line next to the place.
      if (view.mode === 'near') x += x - cx > 180 ? -360 : x - cx < -180 ? 360 : 0;
      const dot = svg('circle', {
        class: q.mag >= 6 ? 'dot major' : 'dot',
        cx: x.toFixed(2),
        cy: (90 - q.lat).toFixed(2),
        r: (Math.max(1.1, (q.mag - 1.5) * 0.95) * Math.max(f.k, 0.08)).toFixed(3),
        'fill-opacity': Math.min(0.9, 0.25 + (q.mag - 2.5) * 0.15).toFixed(2),
        'data-id': q.id,
      });
      const title = svg('title', {});
      title.textContent = `M${q.mag.toFixed(1)} ${q.place}`;
      dot.append(title);
      dot.addEventListener('click', () => select(q.id, true));
      return dot;
    }),
  );
}

function drawList(p) {
  list.replaceChildren(
    ...shown.slice(0, 200).map((q) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.id = q.id;
      button.innerHTML =
        '<span class="mag"></span><span class="place"></span><span class="meta"></span>';
      const [mag, name, meta] = button.children;
      mag.textContent = q.mag.toFixed(1);
      mag.classList.toggle('major', q.mag >= 6);
      mag.classList.toggle('strong', q.mag >= 4.5 && q.mag < 6);
      name.textContent = q.place;
      const parts = [ago(q.time)];
      if (Number.isFinite(q.depth)) parts.push(`${Math.round(q.depth)} km deep`);
      if (view.mode === 'near') parts.push(`${Math.round(km(p.lat, p.lon, q.lat, q.lon))} km away`);
      if (q.tsunami) parts.push('Tsunami');
      meta.textContent = parts.join(' · ');
      button.addEventListener('click', () => select(q.id, false));
      button.addEventListener('mouseenter', () => hover(q.id));
      button.addEventListener('mouseleave', () => hover(''));
      li.append(button);
      return li;
    }),
  );
}

function dotFor(id) {
  return id ? [...dots.children].find((d) => d.getAttribute('data-id') === id) : undefined;
}

function hover(id) {
  for (const dot of dots.querySelectorAll('.ring-hover')) dot.remove();
  const dot = dotFor(id);
  if (dot === undefined) return;
  const ring = svg('circle', {
    class: 'ring ring-hover',
    cx: dot.getAttribute('cx'),
    cy: dot.getAttribute('cy'),
    r: Number(dot.getAttribute('r')) + 1.5 * frame().k,
  });
  dots.append(ring);
}

function select(id, scroll) {
  selected = id;
  for (const b of list.querySelectorAll('button')) b.classList.toggle('on', b.dataset.id === id);
  for (const r of mark.querySelectorAll('.ring')) r.remove();
  const q = shown.find((x) => x.id === id);
  if (q === undefined) {
    detail.textContent = '';
    return;
  }
  const dot = dotFor(id);
  if (dot !== undefined) {
    mark.append(
      svg('circle', {
        class: 'ring',
        cx: dot.getAttribute('cx'),
        cy: dot.getAttribute('cy'),
        r: Number(dot.getAttribute('r')) + 2 * frame().k,
      }),
    );
  }
  const when = new Date(q.time).toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  const parts = [`M${q.mag.toFixed(1)} ${q.place}`, when];
  if (Number.isFinite(q.felt) && q.felt > 0) parts.push(`felt by ${q.felt}`);
  if (q.alert) parts.push(`PAGER ${q.alert}`);
  if (q.tsunami) parts.push('tsunami flag');
  detail.textContent = parts.join(' · ');
  if (scroll) list.querySelector('button.on')?.scrollIntoView?.({ block: 'nearest' });
}

/** The filter buttons matching a selector. */
function buttons(selector) {
  return /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll(selector));
}

function press() {
  for (const b of buttons('[data-mode]'))
    b.setAttribute('aria-pressed', String(b.dataset.mode === view.mode));
  for (const b of buttons('[data-min]'))
    b.setAttribute('aria-pressed', String(Number(b.dataset.min) === view.min));
  for (const b of buttons('[data-range]'))
    b.setAttribute('aria-pressed', String(b.dataset.range === view.range));
}

function change(next) {
  const modeChanged = next.mode !== undefined && next.mode !== view.mode;
  view = { ...view, ...next };
  press();
  render();
  if (modeChanged && data[view.mode] === null) void load();
  dash.storage.set('view', view).catch((err) => dash.log('could not save view:', err?.code ?? err));
}

for (const b of buttons('[data-mode]'))
  b.addEventListener('click', () => change({ mode: b.dataset.mode }));
for (const b of buttons('[data-min]'))
  b.addEventListener('click', () => change({ min: Number(b.dataset.min) }));
for (const b of buttons('[data-range]'))
  b.addEventListener('click', () => change({ range: b.dataset.range }));

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('view');
    if (saved && typeof saved === 'object') {
      if (saved.mode === 'world' || saved.mode === 'near') view.mode = saved.mode;
      if ([2.5, 4.5, 6].includes(saved.min)) view.min = saved.min;
      if (saved.range === 'day' || saved.range === 'week') view.range = saved.range;
    }
  } catch (err) {
    dash.log('could not read view:', err?.code ?? err);
  }
  press();
  render();
  dash.refresh(600, load);
}

dash.onProps(() => {
  data.near = null;
  if (view.mode === 'near') void load();
  else render();
});
void start();
