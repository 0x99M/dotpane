// Active tropical cyclones from the National Hurricane Center's public CurrentStorms.json:
// type, category, wind, pressure, movement and position. No key; refreshed every 15 minutes.
const FEED = 'https://www.nhc.noaa.gov/CurrentStorms.json';
const KINDS = {
  HU: 'Hurricane',
  TS: 'Tropical storm',
  TD: 'Tropical depression',
  STS: 'Subtropical storm',
  STD: 'Subtropical depression',
  PTC: 'Post-tropical cyclone',
  PC: 'Potential tropical cyclone',
  TY: 'Typhoon',
};
const BASINS = { al: 'Atlantic', ep: 'Eastern Pacific', cp: 'Central Pacific' };
const POINTS = 'N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW'.split(' ');
const list = document.getElementById('list');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function category(knots) {
  if (knots >= 137) return 5;
  if (knots >= 113) return 4;
  if (knots >= 96) return 3;
  if (knots >= 83) return 2;
  return 1;
}

function speed(knots, units) {
  if (!Number.isFinite(knots)) return '–';
  if (units === 'knots') return `${Math.round(knots)} kt`;
  if (units === 'km/h') return `${Math.round((knots * 1.852) / 5) * 5} km/h`;
  return `${Math.round((knots * 1.15078) / 5) * 5} mph`;
}

function moving(dir, mph, units) {
  if (!Number.isFinite(dir) || !Number.isFinite(mph)) return '';
  if (mph === 0) return 'Stationary';
  const to = POINTS[Math.round(dir / 22.5) % 16];
  if (units === 'knots') return `${to} at ${Math.round(mph / 1.15078)} kt`;
  if (units === 'km/h') return `${to} at ${Math.round(mph * 1.60934)} km/h`;
  return `${to} at ${Math.round(mph)} mph`;
}

function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

async function load() {
  const basin = String(dash.props.basin ?? 'All');
  const units = String(dash.props.units ?? 'mph');
  document.getElementById('scope').textContent = basin === 'All' ? 'Atlantic & Pacific' : basin;
  try {
    const res = await dash.fetch(FEED, { cache: 600 });
    if (!res.ok) throw new Error(`The Hurricane Center answered ${res.status}.`);
    /** @type {any} */
    const json = await res.json();
    const storms = (Array.isArray(json?.activeStorms) ? json.activeStorms : [])
      .map((s) => ({
        id: String(s?.id ?? ''),
        name: String(s?.name ?? ''),
        kind: String(s?.classification ?? ''),
        knots: Number(s?.intensity),
        pressure: Number(s?.pressure),
        dir: Number(s?.movementDir),
        mph: Number(s?.movementSpeed),
        where: [s?.latitude, s?.longitude].filter((v) => typeof v === 'string').join(' '),
        updated: Date.parse(String(s?.lastUpdate ?? '')),
        url: String(s?.publicAdvisory?.url ?? ''),
      }))
      .filter((s) => s.name)
      .filter((s) => basin === 'All' || BASINS[s.id.slice(0, 2)] === basin)
      .sort((a, b) => (b.knots || 0) - (a.knots || 0));
    render(storms, units, basin);
  } catch (err) {
    dash.log('tropical storms failed:', err?.code ?? String(err));
    list.replaceChildren(
      el(
        'li',
        'empty',
        err?.name === 'DashError'
          ? `Could not reach the Hurricane Center (${err.code}).`
          : String(err?.message ?? 'The Hurricane Center sent something unexpected.'),
      ),
    );
  }
}

function render(storms, units, basin) {
  if (storms.length === 0) {
    const where = basin === 'All' ? 'the Atlantic or the eastern and central Pacific' : basin;
    list.replaceChildren(el('li', 'empty', `No active tropical cyclones in ${where}.`));
    return;
  }
  list.replaceChildren(
    ...storms.map((s) => {
      const li = el('li');
      const b = /** @type {HTMLButtonElement} */ (el('button'));
      b.type = 'button';
      b.title = 'Open the latest public advisory';
      const kind = KINDS[s.kind] ?? s.kind;
      const badge =
        s.kind === 'HU' && Number.isFinite(s.knots)
          ? `Cat ${category(s.knots)}${s.knots >= 96 ? ' major' : ''}`
          : s.kind || '–';
      const facts = [
        speed(s.knots, units),
        Number.isFinite(s.pressure) ? `${Math.round(s.pressure)} mb` : '',
        moving(s.dir, s.mph, units),
      ].filter(Boolean);
      const small = [
        BASINS[s.id.slice(0, 2)] ?? '',
        s.where,
        Number.isFinite(s.updated) ? ago(s.updated) : '',
      ].filter(Boolean);
      b.append(
        el('span', 'name', `${kind} ${s.name}`),
        el('span', `badge ${s.kind}`, badge),
        el('span', 'facts', facts.join(' · ')),
        el('span', 'small', small.join(' · ')),
      );
      b.addEventListener('click', () => {
        if (s.url.startsWith('https://')) void dash.openLink(s.url);
      });
      li.append(b);
      return li;
    }),
  );
}

dash.refresh(900, load);
dash.onProps(load);
