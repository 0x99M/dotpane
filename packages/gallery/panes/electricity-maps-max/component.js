// A grid's last 24 hours from Electricity Maps with the user's token: carbon intensity over the
// renewable share, and for any hour the consumption mix, fossil-free share and imports.
const API = 'https://api.electricitymap.org/v3';
const SVG = 'http://www.w3.org/2000/svg';
const CLEAN = ['wind', 'solar', 'hydro', 'nuclear', 'geothermal', 'biomass', 'hydro discharge'];
const $ = (id) => document.getElementById(id);
const chart = $('chart');

/** @type {{ t: number, g: number, estimated: boolean }[]} */
let carbon = [];
/** @type {Map<number, any>} */
let mixes = new Map();
let picked = 0;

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

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function zone() {
  const z = String(dash.props.zone ?? '').trim();
  return /^[A-Za-z]{2}(-[A-Za-z0-9]{1,8}){0,3}$/.test(z) ? z.toUpperCase() : '';
}

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const pct = (v) => (Number.isFinite(v) ? `${Math.round(v)}%` : '–');
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');

async function get(path, z) {
  const res = await dash.fetch(`${API}${path}?zone=${encodeURIComponent(z)}`, {
    headers: { 'auth-token': '{{secrets.ELECTRICITY_MAPS_TOKEN}}' },
    cache: 1800,
  });
  /** @type {any} */
  const json = await res.json().catch(() => null);
  if (res.status === 401 || res.status === 403)
    throw new Error(
      `Electricity Maps answered ${res.status} — check the token and that it covers ${z}.`,
    );
  if (!res.ok) {
    const said = String(json?.message ?? json?.error ?? '').slice(0, 140);
    throw new Error(`Electricity Maps answered ${res.status}${said ? `: ${said}` : '.'}`);
  }
  return Array.isArray(json?.history) ? json.history : [];
}

async function load() {
  const z = zone();
  $('zone').textContent = z ? `Grid mix · ${z}` : 'Grid mix';
  if (!z) {
    say('Type an Electricity Maps zone in settings, such as DE or FR.');
    return;
  }
  try {
    const [ci, pb] = await Promise.all([
      get('/carbon-intensity/history', z),
      get('/power-breakdown/history', z),
    ]);
    carbon = ci
      .map((h) => ({
        t: Date.parse(String(h?.datetime ?? '')),
        g: h?.carbonIntensity === null ? NaN : Number(h?.carbonIntensity),
        estimated: Boolean(h?.isEstimated),
      }))
      .filter((h) => Number.isFinite(h.t) && Number.isFinite(h.g))
      .sort((a, b) => a.t - b.t);
    mixes = new Map(
      pb
        .map((h) => /** @type {[number, any]} */ ([Date.parse(String(h?.datetime ?? '')), h]))
        .filter(([t]) => Number.isFinite(t)),
    );
    if (carbon.length === 0 && mixes.size === 0)
      throw new Error(`Electricity Maps has no recent figures for ${z}.`);
    const times = [...carbon.map((c) => c.t), ...mixes.keys()];
    if (!times.includes(picked)) picked = Math.max(...times);
    say('');
  } catch (err) {
    dash.log('grid mix failed:', err?.code ?? String(err));
    say(
      err?.name === 'DashError'
        ? `Could not reach Electricity Maps (${err.code}).`
        : String(err?.message ?? 'Electricity Maps sent something unexpected.'),
    );
  }
  render();
}

function drawChart() {
  chart.replaceChildren();
  $('axis').replaceChildren();
  const times = [...new Set([...carbon.map((c) => c.t), ...mixes.keys()])].sort((a, b) => a - b);
  if (times.length < 2) {
    $('ymax').textContent = '';
    return;
  }
  const t0 = times[0];
  const t1 = times[times.length - 1];
  const x = (t) => ((t - t0) / (t1 - t0)) * 480;
  const top = Math.max(100, Math.ceil(Math.max(...carbon.map((c) => c.g), 0) / 100) * 100);
  $('ymax').textContent = `${top} g`;
  const renew = times
    .map((t) => [t, Number(mixes.get(t)?.renewablePercentage)])
    .filter(([, v]) => Number.isFinite(v));
  if (renew.length > 1) {
    const pts = renew.map(([t, v]) => `${x(t).toFixed(1)},${(200 - (v / 100) * 196).toFixed(1)}`);
    chart.append(
      svg('polygon', {
        class: 'renew',
        points: `${x(renew[0][0]).toFixed(1)},200 ${pts.join(' ')} ${x(renew[renew.length - 1][0]).toFixed(1)},200`,
      }),
    );
  }
  if (carbon.length > 1)
    chart.append(
      svg('polyline', {
        class: 'line',
        points: carbon
          .map((c) => `${x(c.t).toFixed(1)},${(200 - (c.g / top) * 196).toFixed(1)}`)
          .join(' '),
      }),
    );
  chart.append(svg('line', { class: 'cursor', x1: x(picked), x2: x(picked), y1: 0, y2: 200 }));
  for (let i = 0; i < times.length; i += 6) {
    const s = el('span', '', clock(times[i]));
    const pos = (x(times[i]) / 480) * 100;
    if (pos > 94) continue;
    s.style.left = `${Math.max(5, pos)}%`;
    $('axis').append(s);
  }
  const values = carbon.map((c) => c.g);
  chart.setAttribute(
    'aria-label',
    values.length
      ? `Carbon intensity over 24 hours, from ${Math.round(Math.min(...values))} to ${Math.round(Math.max(...values))} grams per kWh`
      : 'Renewable share over 24 hours',
  );
}

function drawHour() {
  // The two histories share hourly timestamps; allow a few minutes either way.
  const c = carbon.find((x) => Math.abs(x.t - picked) < 600000);
  const mt = [...mixes.keys()].find((t) => Math.abs(t - picked) < 600000);
  const m = mt === undefined ? undefined : mixes.get(mt);
  $('hour').textContent = picked
    ? `${clock(picked)}${c?.estimated || m?.isEstimated ? ' · estimated' : ''}`
    : '';
  $('g').textContent = c ? `${Math.round(c.g)} g` : '–';
  $('ff').textContent = pct(Number(m?.fossilFreePercentage));
  $('re').textContent = pct(Number(m?.renewablePercentage));
  const imp = Number(m?.powerImportTotal);
  const exp = Number(m?.powerExportTotal);
  $('imp').textContent =
    Number.isFinite(imp) && Number.isFinite(exp)
      ? `${imp - exp >= 0 ? '' : '−'}${Math.abs(Math.round(imp - exp)).toLocaleString()} MW`
      : '–';
  const breakdown = m?.powerConsumptionBreakdown;
  const parts =
    breakdown && typeof breakdown === 'object'
      ? Object.entries(breakdown)
          .map(([k, v]) => ({ k, v: Number(v) }))
          .filter((p) => Number.isFinite(p.v) && p.v > 0)
      : [];
  const total = parts.reduce((s, p) => s + p.v, 0);
  if (parts.length === 0 || total <= 0) {
    $('mix').replaceChildren(el('li', '', m ? 'No mix for this hour.' : 'No mix yet.'));
  } else {
    $('mix').replaceChildren(
      ...parts
        .sort((a, b) => b.v - a.v)
        .map((p) => {
          const li = el('li');
          const track = el('span', 'track');
          const fill = el('span', CLEAN.includes(p.k) ? 'fill clean' : 'fill');
          const share = (p.v / total) * 100;
          fill.style.width = `${share.toFixed(1)}%`;
          track.append(fill);
          li.title = `${Math.round(p.v).toLocaleString()} MW`;
          li.append(
            el('span', 'name', cap(p.k)),
            track,
            el('span', 'pct', `${share.toFixed(share < 10 ? 1 : 0)}%`),
          );
          return li;
        }),
    );
  }
  const imports = m?.powerImportBreakdown;
  const from =
    imports && typeof imports === 'object'
      ? Object.entries(imports)
          .map(([k, v]) => [k, Number(v)])
          .filter(([, v]) => Number.isFinite(v) && Number(v) > 0)
          .sort((a, b) => Number(b[1]) - Number(a[1]))
          .slice(0, 5)
          .map(([k, v]) => `${k} ${Math.round(Number(v)).toLocaleString()} MW`)
      : [];
  $('imports').textContent = from.length ? `Imports: ${from.join(' · ')}` : '';
}

function render() {
  drawChart();
  drawHour();
}

chart.addEventListener('click', (e) => {
  const times = [...new Set([...carbon.map((c) => c.t), ...mixes.keys()])].sort((a, b) => a - b);
  if (times.length < 2) return;
  const box = chart.getBoundingClientRect();
  const f = box.width > 0 ? (e.clientX - box.left) / box.width : 1;
  const t = times[0] + f * (times[times.length - 1] - times[0]);
  picked = times.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
  render();
});

dash.refresh(1800, load);
dash.onProps(() => {
  picked = 0;
  void load();
});
