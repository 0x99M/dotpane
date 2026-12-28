// Great Britain's grid carbon intensity: now, a 48-hour forecast chart with the greenest
// window marked, all regions ranked, and the generation mix (NESO Carbon Intensity API).
const API = 'https://api.carbonintensity.org.uk';
const SVG = 'http://www.w3.org/2000/svg';
const SLOT = 1800000;
const CLEAN = ['wind', 'solar', 'hydro', 'nuclear'];
const chart = document.getElementById('chart');
const axis = document.getElementById('axis');
const windowNote = document.getElementById('window');
const mixList = document.getElementById('mix');
const regionList = document.getElementById('regions');
const scopeRegion = document.getElementById('scope-region');

const data = { forecast: null, regions: null, mix: null };
let tab = 'mix';
let scope = 'gb';
let picked = '';
let problem = '';

function svg(name, attrs) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function cap(text) {
  return text ? text[0].toUpperCase() + text.slice(1) : '';
}

function myRegion() {
  return picked || String(dash.props.region ?? '') || 'London';
}

function hours() {
  const n = Number(dash.props.windowHours);
  return Number.isFinite(n) ? Math.max(1, Math.min(12, Math.round(n))) : 3;
}

function clock(time) {
  return new Date(time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function dayClock(time) {
  return new Date(time).toLocaleString('en-GB', {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function setIndex(node, index) {
  const level = typeof index === 'string' ? index : '';
  node.textContent = cap(level);
  node.className = `index ${level.replace(/\s+/g, '-')}`;
}

/** The URL's start is one minute into the current half hour, so the first slot is "now". */
function forecastUrl() {
  const start = new Date(Math.floor(Date.now() / SLOT) * SLOT + 60000);
  return `${API}/intensity/${start.toISOString().slice(0, 16)}Z/fw48h`;
}

async function get(url) {
  const res = await dash.fetch(url, { headers: { accept: 'application/json' }, cache: 1800 });
  if (!res.ok) throw new Error(`The Carbon Intensity API answered ${res.status}.`);
  /** @type {any} */
  const json = await res.json();
  return json?.data;
}

function mixOf(list) {
  return (Array.isArray(list) ? list : [])
    .map((m) => ({ fuel: String(m?.fuel ?? ''), perc: Number(m?.perc) }))
    .filter((m) => m.fuel && Number.isFinite(m.perc) && m.perc > 0)
    .sort((a, b) => b.perc - a.perc);
}

async function load() {
  const [forecast, regional, generation] = await Promise.allSettled([
    get(forecastUrl()),
    get(`${API}/regional`),
    get(`${API}/generation`),
  ]);
  problem = '';
  if (forecast.status === 'fulfilled' && Array.isArray(forecast.value)) {
    data.forecast = forecast.value
      .map((s) => ({
        from: Date.parse(s?.from ?? ''),
        to: Date.parse(s?.to ?? ''),
        g: Number(s?.intensity?.actual ?? s?.intensity?.forecast),
        index: s?.intensity?.index,
      }))
      .filter((s) => Number.isFinite(s.from) && Number.isFinite(s.to) && Number.isFinite(s.g));
  }
  if (regional.status === 'fulfilled') {
    const regions = Array.isArray(regional.value) ? regional.value[0]?.regions : undefined;
    if (Array.isArray(regions))
      data.regions = regions
        .map((r) => ({
          name: String(r?.shortname ?? ''),
          g: Number(r?.intensity?.forecast),
          index: r?.intensity?.index,
          mix: mixOf(r?.generationmix),
        }))
        .filter((r) => r.name && Number.isFinite(r.g));
  }
  if (generation.status === 'fulfilled') data.mix = mixOf(generation.value?.generationmix);
  const failed = [forecast, regional, generation].find((r) => r.status === 'rejected');
  if (failed && failed.status === 'rejected') {
    dash.log('Carbon Intensity call failed:', failed.reason?.code ?? failed.reason);
    problem =
      failed.reason?.name === 'DashError'
        ? 'Could not reach the Carbon Intensity API.'
        : String(failed.reason?.message ?? 'The Carbon Intensity API did not answer.');
  }
  if (data.forecast !== null || data.regions !== null) {
    document.getElementById('updated').textContent = `Updated ${clock(Date.now())}`;
  }
  render();
}

function drawNow() {
  const now =
    data.forecast?.find((s) => s.from <= Date.now() && Date.now() < s.to) ?? data.forecast?.[0];
  const gb = data.regions?.find((r) => r.name === 'GB');
  const value = now?.g ?? gb?.g;
  document.getElementById('gb-value').textContent = Number.isFinite(value)
    ? String(Math.round(value))
    : '–';
  setIndex(document.getElementById('gb-index'), now?.index ?? gb?.index);
  const mine = data.regions?.find((r) => r.name === myRegion());
  document.getElementById('mine').textContent = mine
    ? `${mine.name}: ${Math.round(mine.g)} g${mine.index ? ` · ${mine.index}` : ''}`
    : '';
}

function bestWindow(slots) {
  const k = hours() * 2;
  const future = slots.filter((s) => s.to > Date.now());
  if (future.length < k) return null;
  let best = null;
  for (let i = 0; i + k <= future.length; i += 1) {
    const part = future.slice(i, i + k);
    const avg = part.reduce((sum, s) => sum + s.g, 0) / k;
    if (best === null || avg < best.avg) best = { from: part[0].from, to: part[k - 1].to, avg };
  }
  return best;
}

function drawChart() {
  const slots = data.forecast ?? [];
  chart.replaceChildren();
  axis.replaceChildren();
  if (slots.length < 2) {
    document.getElementById('ymax').textContent = '';
    windowNote.textContent =
      problem || (data.forecast === null ? 'Loading the forecast…' : 'No forecast right now.');
    return;
  }
  const t0 = slots[0].from;
  const t1 = slots[slots.length - 1].to;
  const top = Math.max(100, Math.ceil(Math.max(...slots.map((s) => s.g)) / 50) * 50);
  const x = (t) => ((t - t0) / (t1 - t0)) * 960;
  const y = (g) => 200 - (g / top) * 190;
  document.getElementById('ymax').textContent = `${top} g`;
  const best = bestWindow(slots);
  if (best)
    chart.append(
      svg('rect', {
        class: 'best',
        x: x(best.from),
        y: 0,
        width: x(best.to) - x(best.from),
        height: 200,
      }),
    );
  const points = slots.flatMap((s) => [
    `${x(s.from).toFixed(1)},${y(s.g).toFixed(1)}`,
    `${x(s.to).toFixed(1)},${y(s.g).toFixed(1)}`,
  ]);
  chart.append(
    svg('polygon', { class: 'area', points: `0,200 ${points.join(' ')} 960,200` }),
    svg('polyline', { class: 'line', points: points.join(' ') }),
  );
  const now = Date.now();
  if (now > t0 && now < t1)
    chart.append(svg('line', { class: 'nowline', x1: x(now), x2: x(now), y1: 0, y2: 200 }));
  const first = Math.ceil(t0 / (6 * 3600000)) * 6 * 3600000;
  for (let t = first; t < t1; t += 6 * 3600000) {
    const pct = (x(t) / 960) * 100;
    if (pct < 4 || pct > 96) continue;
    const d = new Date(t);
    const label =
      d.getHours() === 0 ? d.toLocaleDateString('en-GB', { weekday: 'short' }) : clock(t);
    const span = el('span', '', label);
    span.style.left = `${pct}%`;
    axis.append(span);
  }
  const low = slots.reduce((a, b) => (b.g < a.g ? b : a));
  const high = slots.reduce((a, b) => (b.g > a.g ? b : a));
  chart.setAttribute(
    'aria-label',
    `Carbon intensity forecast for the next 48 hours, from ${Math.round(low.g)} to ${Math.round(high.g)} grams per kWh`,
  );
  windowNote.textContent = best
    ? `Greenest ${hours()} h: ${dayClock(best.from)}–${clock(best.to)}, about ${Math.round(best.avg)} g`
    : problem;
}

function drawMix() {
  const region = data.regions?.find((r) => r.name === myRegion());
  scopeRegion.textContent = myRegion();
  const mix = scope === 'region' ? (region?.mix ?? []) : (data.mix ?? []);
  if (mix.length === 0) {
    mixList.replaceChildren(
      el(
        'li',
        '',
        data.mix === null && !problem ? 'Loading the mix…' : 'No mix figures right now.',
      ),
    );
    return;
  }
  mixList.replaceChildren(
    ...mix.map((m) => {
      const li = el('li');
      const track = el('span', 'track');
      const fill = el('span', CLEAN.includes(m.fuel) ? 'fill clean' : 'fill');
      fill.style.width = `${Math.max(0, Math.min(100, m.perc))}%`;
      track.append(fill);
      li.append(el('span', 'name', cap(m.fuel)), track, el('span', 'pct', `${m.perc.toFixed(1)}%`));
      return li;
    }),
  );
}

function drawRegions() {
  const regions = (data.regions ?? []).filter((r) => r.name !== 'GB').sort((a, b) => a.g - b.g);
  if (regions.length === 0) {
    regionList.replaceChildren(
      el(
        'li',
        '',
        data.regions === null && !problem ? 'Loading regions…' : 'No regional figures right now.',
      ),
    );
    return;
  }
  regionList.replaceChildren(
    ...regions.map((r) => {
      const li = el('li');
      const b = /** @type {HTMLButtonElement} */ (el('button'));
      b.type = 'button';
      b.setAttribute('aria-current', String(r.name === myRegion()));
      const index = el('span');
      setIndex(index, r.index);
      b.append(el('span', 'name', r.name), el('span', 'g', `${Math.round(r.g)} g`), index);
      b.addEventListener('click', () => {
        picked = r.name;
        scope = 'region';
        tab = 'mix';
        dash.storage
          .set('region', r.name)
          .catch((err) => dash.log('could not save region:', err?.code ?? err));
        render();
      });
      li.append(b);
      return li;
    }),
  );
}

function press() {
  for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('[data-tab]')
  ))
    b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
  for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('[data-scope]')
  ))
    b.setAttribute('aria-pressed', String(b.dataset.scope === scope));
  document.getElementById('mix-view').hidden = tab !== 'mix';
  regionList.hidden = tab !== 'regions';
}

function render() {
  press();
  drawNow();
  drawChart();
  drawMix();
  drawRegions();
}

for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('[data-tab]')
))
  b.addEventListener('click', () => {
    tab = b.dataset.tab ?? 'mix';
    render();
  });
for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('[data-scope]')
))
  b.addEventListener('click', () => {
    scope = b.dataset.scope ?? 'gb';
    render();
  });

async function start() {
  try {
    const saved = await dash.storage.get('region');
    if (typeof saved === 'string' && saved.length <= 80) picked = saved;
  } catch (err) {
    dash.log('could not read region:', err?.code ?? err);
  }
  render();
  dash.refresh(1800, load);
}

dash.onProps(() => {
  picked = '';
  dash.storage
    .remove('region')
    .catch((err) => dash.log('could not clear region:', err?.code ?? err));
  render();
});
void start();
