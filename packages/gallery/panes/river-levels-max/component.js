// Watches several USGS stream gauges (USGS Water Data API, your free key): height, flow and a
// flood category from the NWS gauge thresholds for each, plus a 7-day chart of the chosen site.
const API = 'https://api.waterdata.usgs.gov/ogcapi/v1/collections';
const NWPS = 'https://api.water.noaa.gov/nwps/v1/gauges';
const SVG = 'http://www.w3.org/2000/svg';
const HEIGHT = '00065';
const FLOW = '00060';
const LEVELS = [
  ['major', 'Major flood'],
  ['moderate', 'Moderate flood'],
  ['minor', 'Minor flood'],
  ['action', 'Action stage'],
];
const sitesEl = document.getElementById('sites');
const chart = document.getElementById('chart');
const note = document.getElementById('note');
const facts = document.getElementById('facts');

class Problem extends Error {}

const state = {
  /** site → { height, flow } latest readings */
  latest: new Map(),
  names: new Map(),
  /** site → flood stages in feet, or null when the NWS has none */
  floods: new Map(),
  series: new Map(),
  selected: '',
  param: HEIGHT,
};

function sites() {
  const raw = Array.isArray(dash.props.sites) ? dash.props.sites : [];
  const ids = raw.map((s) => String(s).replace(/\D/g, '')).filter((s) => s.length >= 8);
  return [...new Set(ids)].filter((s) => s.length <= 15).slice(0, 6);
}

async function usgs(url, cache) {
  const res = await dash.fetch(url, { headers: { 'x-api-key': '{{secrets.USGS_KEY}}' }, cache });
  if (res.status === 401 || res.status === 403)
    throw new Problem('USGS refused the key — check it in settings.');
  if (res.status === 429) throw new Problem('USGS rate limit reached. Trying again later.');
  if (!res.ok) throw new Problem(`USGS answered ${res.status}. Trying again in 15 minutes.`);
  return /** @type {any} */ (await res.json());
}

function props(json) {
  const features = Array.isArray(json?.features) ? json.features : [];
  return features.map((f) => ({ ...(f?.properties ?? {}), id: String(f?.id ?? '') }));
}

function reading(p) {
  const r = { t: Date.parse(p.time), v: Number(p.value) };
  return Number.isFinite(r.t) && Number.isFinite(r.v) ? r : null;
}

function title(name) {
  if (name !== name.toUpperCase()) return name;
  return name
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/, ([A-Za-z]{2})\b/g, (_m, st) => `, ${st.toUpperCase()}`);
}

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function cfs(v) {
  return `${Math.round(v).toLocaleString('en-US')} ft³/s`;
}

async function loadNames(ids) {
  const missing = ids.filter((id) => !state.names.has(id));
  if (missing.length === 0) return;
  try {
    const json = await usgs(
      `${API}/monitoring-locations/items?f=json&skipGeometry=true&properties=monitoring_location_name&id=${missing.map((id) => `USGS-${id}`).join(',')}`,
      3600,
    );
    for (const p of props(json)) {
      const name = String(p.monitoring_location_name ?? '').trim();
      if (name) state.names.set(p.id.replace(/^USGS-/, ''), title(name));
    }
  } catch (err) {
    dash.log('site names failed:', err?.message ?? err?.code ?? err);
  }
}

/** The NWS action and flood stages for a USGS site, read once (they rarely change). */
async function loadFlood(id) {
  if (state.floods.has(id)) return;
  state.floods.set(id, null);
  try {
    const res = await dash.fetch(`${NWPS}/${id}`, { cache: 3600 });
    if (!res.ok) return;
    /** @type {any} */
    const json = await res.json();
    const cats = json?.flood?.categories ?? {};
    const stages = {};
    for (const [key] of LEVELS) {
      const v = Number(cats[key]?.stage);
      if (Number.isFinite(v) && v > -9000) stages[key] = v;
    }
    if (Object.keys(stages).length > 0) state.floods.set(id, stages);
  } catch (err) {
    dash.log('NWS gauge failed:', err?.code ?? err);
  }
}

function category(id) {
  const stages = state.floods.get(id);
  const h = state.latest.get(id)?.height;
  if (!stages || !h) return null;
  const hit = LEVELS.find(([key]) => stages[key] !== undefined && h.v >= stages[key]);
  if (hit === undefined) return { key: 'normal', label: 'Below action' };
  return { key: hit[0], label: hit[1] };
}

async function loadSeries(id, param) {
  const json = await usgs(
    `${API}/continuous/items?f=json&monitoring_location_id=USGS-${id}&parameter_code=${param}&time=P7D&properties=time,value,time_series_id&skipGeometry=true&limit=3000`,
    900,
  );
  const ts = state.latest.get(id)?.[param === HEIGHT ? 'height' : 'flow']?.ts;
  const points = props(json)
    .filter((p) => !ts || p.time_series_id === ts)
    .map(reading)
    .filter((r) => r !== null)
    .sort((a, b) => a.t - b.t);
  state.series.set(`${id}:${param}`, points);
}

async function load() {
  const ids = sites();
  if (ids.length === 0) {
    sitesEl.replaceChildren();
    note.textContent = 'Add USGS site numbers (8 to 15 digits) in settings.';
    return;
  }
  if (!ids.includes(state.selected)) state.selected = ids[0];
  try {
    const json = await usgs(
      `${API}/latest-continuous/items?f=json&skipGeometry=true&parameter_code=${HEIGHT},${FLOW}&properties=monitoring_location_id,parameter_code,time,value,time_series_id&monitoring_location_id=${ids.map((id) => `USGS-${id}`).join(',')}`,
      600,
    );
    state.latest.clear();
    for (const p of props(json)) {
      const id = String(p.monitoring_location_id ?? '').replace(/^USGS-/, '');
      const r = reading(p);
      if (!r) continue;
      const entry = state.latest.get(id) ?? {};
      const key = p.parameter_code === HEIGHT ? 'height' : 'flow';
      // A site can have two gauges for one parameter (say head- and tailwater): keep the first.
      if (entry[key] === undefined) entry[key] = { ...r, ts: String(p.time_series_id ?? '') };
      state.latest.set(id, entry);
    }
    await Promise.all([loadNames(ids), ...ids.map(loadFlood)]);
    state.series.clear();
    await loadSeries(state.selected, state.param);
    note.textContent = 'Provisional USGS data · flood stages from the National Weather Service';
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('USGS call failed:', err?.code ?? err);
      note.textContent = 'Could not reach USGS.';
    }
  }
  render();
}

function render() {
  const ids = sites();
  sitesEl.replaceChildren(
    ...ids.map((id) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'site';
      b.setAttribute('aria-pressed', String(id === state.selected));
      b.innerHTML =
        '<span class="name"></span><span class="value"></span><span class="chip"></span><span class="flow"></span>';
      const [name, value, chip, flow] = b.children;
      const latest = state.latest.get(id) ?? {};
      name.textContent = state.names.get(id) ?? `USGS ${id}`;
      value.textContent = latest.height ? `${latest.height.v.toFixed(2)} ft` : '–';
      const cat = category(id);
      if (cat) {
        chip.textContent = cat.label;
        chip.classList.toggle('action', cat.key === 'action');
        chip.classList.toggle('flood', cat.key !== 'action' && cat.key !== 'normal');
      } else chip.remove();
      flow.textContent = latest.flow ? `Flow ${cfs(latest.flow.v)}` : 'No flow reading';
      b.addEventListener('click', () => pick(id));
      li.append(b);
      return li;
    }),
  );
  for (const btn of document.querySelectorAll('[data-param]'))
    btn.setAttribute('aria-pressed', String(btn.getAttribute('data-param') === state.param));
  document.getElementById('title').textContent =
    state.names.get(state.selected) ?? (state.selected ? `USGS ${state.selected}` : 'River gauges');
  draw();
}

function el(name, attrs, text) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function draw() {
  chart.replaceChildren();
  const id = state.selected;
  const points = state.series.get(`${id}:${state.param}`) ?? [];
  const isHeight = state.param === HEIGHT;
  if (points.length < 2) {
    facts.textContent = id ? `No ${isHeight ? 'gauge height' : 'flow'} in the last 7 days.` : '';
    return;
  }
  const stages = isHeight ? (state.floods.get(id) ?? {}) : {};
  const values = points.map((p) => p.v);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  // Always show how far the river is from the action and minor flood stages.
  for (const key of ['action', 'minor'])
    if (stages[key] !== undefined) hi = Math.max(hi, stages[key]);
  const pad = Math.max((hi - lo) * 0.08, isHeight ? 0.1 : 1);
  lo -= pad;
  hi += pad;
  const L = 44;
  const R = 396;
  const T = 6;
  const B = 180;
  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const x = (t) => L + ((t - t0) / Math.max(t1 - t0, 1)) * (R - L);
  const y = (v) => B - ((v - lo) / (hi - lo)) * (B - T);
  const fmt = (v) => (isHeight ? v.toFixed(1) : Math.round(v).toLocaleString('en-US'));
  for (const v of [lo + pad, (lo + hi) / 2, hi - pad]) {
    chart.append(el('line', { class: 'grid', x1: L, x2: R, y1: y(v), y2: y(v) }));
    chart.append(
      el('text', { class: 'axis', x: L - 4, y: y(v) + 3, 'text-anchor': 'end' }, fmt(v)),
    );
  }
  const day = 86400000;
  for (let t = Math.ceil(t0 / day) * day; t < t1; t += day) {
    const label = new Date(t).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    chart.append(el('text', { class: 'axis', x: x(t), y: 196, 'text-anchor': 'middle' }, label));
  }
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`);
  chart.append(el('path', { class: 'area', d: `${d.join('')}L${R} ${B}L${L} ${B}Z` }));
  for (const [key, label] of LEVELS) {
    const v = stages[key];
    if (v === undefined || v > hi || v < lo) continue;
    chart.append(
      el('line', {
        class: `stage ${key === 'action' ? '' : 'flood'}`,
        x1: L,
        x2: R,
        y1: y(v),
        y2: y(v),
      }),
    );
    chart.append(
      el(
        'text',
        { class: 'stage-label', x: R - 2, y: y(v) - 3, 'text-anchor': 'end' },
        `${label} ${v} ft`,
      ),
    );
  }
  chart.append(el('path', { class: 'line', d: d.join('') }));
  const last = points[points.length - 1];
  const unit = isHeight ? 'ft' : 'ft³/s';
  chart.setAttribute(
    'aria-label',
    `${isHeight ? 'Gauge height' : 'Flow'} over 7 days, from ${fmt(Math.min(...values))} to ${fmt(Math.max(...values))} ${unit}`,
  );
  const parts = [
    `Now ${isHeight ? `${last.v.toFixed(2)} ft` : cfs(last.v)}`,
    `7-day range ${fmt(Math.min(...values))}–${fmt(Math.max(...values))} ${unit}`,
  ];
  if (isHeight && stages.minor !== undefined) {
    const gap = stages.minor - last.v;
    parts.push(gap > 0 ? `${gap.toFixed(2)} ft below flood stage` : 'At or above flood stage');
  } else if (isHeight && state.floods.get(id) === null) parts.push('No NWS flood stages here');
  parts.push(`updated ${ago(last.t)}`);
  facts.textContent = parts.join(' · ');
}

async function pick(id) {
  state.selected = id;
  render();
  save();
  await ensureSeries();
}

async function ensureSeries() {
  const key = `${state.selected}:${state.param}`;
  if (state.series.has(key) || !state.selected) return;
  try {
    await loadSeries(state.selected, state.param);
  } catch (err) {
    note.textContent = err instanceof Problem ? err.message : 'Could not reach USGS.';
  }
  draw();
}

function save() {
  dash.storage
    .set('view', { selected: state.selected, param: state.param })
    .catch((err) => dash.log('could not save view:', err?.code ?? err));
}

for (const btn of document.querySelectorAll('[data-param]'))
  btn.addEventListener('click', () => {
    state.param = btn.getAttribute('data-param') === FLOW ? FLOW : HEIGHT;
    render();
    save();
    void ensureSeries();
  });

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('view');
    if (saved && typeof saved === 'object') {
      if (typeof saved.selected === 'string') state.selected = saved.selected;
      if (saved.param === FLOW) state.param = FLOW;
    }
  } catch (err) {
    dash.log('could not read view:', err?.code ?? err);
  }
  render();
  dash.refresh(900, load);
}

dash.onProps(() => void load());
void start();
