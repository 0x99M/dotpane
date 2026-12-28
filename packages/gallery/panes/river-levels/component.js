// Shows the latest gauge height and flow at a USGS stream gauge (USGS Water Data API, your
// free key), a 24-hour chart of the gauge height, and whether the river is rising or falling.
const API = 'https://api.waterdata.usgs.gov/ogcapi/v1/collections';
const SVG = 'http://www.w3.org/2000/svg';
const chart = document.getElementById('chart');
const note = document.getElementById('note');
const names = new Map();

class Problem extends Error {}

function site() {
  const digits = String(dash.props.site ?? '').replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? digits : '';
}

async function get(url, cache) {
  const res = await dash.fetch(url, { headers: { 'x-api-key': '{{secrets.USGS_KEY}}' }, cache });
  if (res.status === 401 || res.status === 403)
    throw new Problem('USGS refused the key — check it in settings.');
  if (res.status === 429) throw new Problem('USGS rate limit reached. Trying again later.');
  if (!res.ok) throw new Problem(`USGS answered ${res.status}. Trying again in 15 minutes.`);
  return /** @type {any} */ (await res.json());
}

/** Readings of one parameter, oldest first. */
function series(json, code) {
  const features = Array.isArray(json?.features) ? json.features : [];
  const rows = features.map((f) => f?.properties ?? {}).filter((p) => p.parameter_code === code);
  // A site can have two gauges for one parameter (say head- and tailwater): keep the first.
  const first = rows[0]?.time_series_id;
  return rows
    .filter((p) => p.time_series_id === first)
    .map((p) => ({
      t: Date.parse(p.time),
      v: Number(p.value),
      unit: String(p.unit_of_measure ?? ''),
    }))
    .filter((r) => Number.isFinite(r.t) && Number.isFinite(r.v))
    .sort((a, b) => a.t - b.t);
}

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function title(name) {
  // USGS names are often upper case: "POTOMAC RIVER NEAR WASH, DC".
  if (name !== name.toUpperCase()) return name;
  return name
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/, ([A-Za-z]{2})\b/g, (_m, state) => `, ${state.toUpperCase()}`);
}

function unitOf(unit) {
  return unit === 'ft^3/s' ? 'ft³/s' : unit;
}

async function siteName(id) {
  if (names.has(id)) return names.get(id);
  try {
    const json = await get(
      `${API}/monitoring-locations/items/USGS-${id}?f=json&skipGeometry=true&properties=monitoring_location_name`,
      3600,
    );
    const name = String(json?.properties?.monitoring_location_name ?? '').trim();
    if (name) names.set(id, title(name));
  } catch (err) {
    dash.log('site name failed:', err?.code ?? err?.message ?? err);
  }
  return names.get(id) ?? `USGS ${id}`;
}

function draw(points) {
  chart.replaceChildren();
  if (points.length < 2) return;
  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const lo = Math.min(...points.map((p) => p.v));
  const hi = Math.max(...points.map((p) => p.v));
  const pad = Math.max((hi - lo) * 0.15, 0.05);
  const x = (t) => ((t - t0) / Math.max(t1 - t0, 1)) * 300;
  const y = (v) => 86 - ((v - (lo - pad)) / (hi - lo + 2 * pad)) * 82;
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`);
  const area = document.createElementNS(SVG, 'path');
  area.setAttribute('class', 'area');
  area.setAttribute('d', `${line.join('')}L300 90L0 90Z`);
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('class', 'line');
  path.setAttribute('d', line.join(''));
  chart.append(area, path);
  chart.setAttribute(
    'aria-label',
    `Gauge height over 24 hours, from ${lo.toFixed(2)} to ${hi.toFixed(2)} feet`,
  );
}

function trend(points) {
  const trendEl = document.getElementById('trend');
  const last = points[points.length - 1];
  const before = [...points].reverse().find((p) => p.t <= last.t - 3 * 3600000);
  trendEl.className = '';
  if (before === undefined) {
    trendEl.textContent = '';
    return;
  }
  const change = last.v - before.v;
  if (Math.abs(change) < 0.05) trendEl.textContent = 'Steady';
  else {
    trendEl.textContent = `${change > 0 ? 'Rising' : 'Falling'} ${Math.abs(change).toFixed(2)} ft`;
    trendEl.className = change > 0 ? 'rising' : 'falling';
  }
}

async function load() {
  const id = site();
  const nameEl = document.getElementById('name');
  if (!id) {
    nameEl.textContent = 'River level';
    note.textContent = 'Enter a USGS site number (8 to 15 digits) in settings.';
    return;
  }
  try {
    const json = await get(
      `${API}/continuous/items?f=json&monitoring_location_id=USGS-${id}&parameter_code=00060,00065&time=PT24H&properties=parameter_code,time,value,unit_of_measure,time_series_id&skipGeometry=true&limit=2000`,
      600,
    );
    nameEl.textContent = await siteName(id);
    const stage = series(json, '00065');
    const flow = series(json, '00060');
    const last = stage[stage.length - 1];
    const lastFlow = flow[flow.length - 1];
    if (last === undefined && lastFlow === undefined) {
      note.textContent = `No gauge height or flow from site ${id} in the last 24 hours.`;
      return;
    }
    document.getElementById('stage').textContent = last ? last.v.toFixed(2) : '–';
    document.getElementById('stage-unit').textContent = last ? unitOf(last.unit || 'ft') : '';
    document.getElementById('flow').textContent = lastFlow
      ? `Flow ${Math.round(lastFlow.v).toLocaleString('en-US')} ${unitOf(lastFlow.unit || 'ft^3/s')}`
      : 'No flow reading';
    if (stage.length > 0) {
      draw(stage);
      trend(stage);
    }
    note.textContent = `Gauge height · updated ${ago((last ?? lastFlow).t)} · provisional data`;
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('USGS call failed:', err?.code ?? err);
      note.textContent = 'Could not reach USGS.';
    }
  }
}

dash.refresh(900, load);
dash.onProps(load);
