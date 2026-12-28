// Active tropical cyclones from the National Hurricane Center on a basin map, with details and the
// latest public advisory text; on quiet days the Tropical Weather Outlooks. No key.
const NHC = 'https://www.nhc.noaa.gov';
const SVG = 'http://www.w3.org/2000/svg';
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
const OUTLOOKS = [
  { key: 'at', name: 'Atlantic outlook', url: `${NHC}/text/MIATWOAT.shtml` },
  { key: 'ep', name: 'Eastern Pacific outlook', url: `${NHC}/text/MIATWOEP.shtml` },
];
const POINTS = 'N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW'.split(' ');
// Map: 180° W to 10° W, equator to 55° N.
const LON0 = -180;
const LON1 = -10;
const LAT0 = 55;
const $ = (id) => document.getElementById(id);
const map = $('map');

/** @type {any[]} */
let storms = [];
let picked = '';
let outlook = 'at';
let problem = '';
/** @type {Map<string, string>} */
const texts = new Map();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(name, attrs, text) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function units() {
  return String(dash.props.units ?? 'mph');
}

function speed(knots) {
  if (!Number.isFinite(knots)) return '–';
  if (units() === 'knots') return `${Math.round(knots)} kt`;
  if (units() === 'km/h') return `${Math.round((knots * 1.852) / 5) * 5} km/h`;
  return `${Math.round((knots * 1.15078) / 5) * 5} mph`;
}

function moving(dir, mph) {
  if (!Number.isFinite(dir) || !Number.isFinite(mph)) return '–';
  if (mph === 0) return 'Stationary';
  const to = POINTS[Math.round(dir / 22.5) % 16];
  if (units() === 'knots') return `${to} ${Math.round(mph / 1.15078)} kt`;
  if (units() === 'km/h') return `${to} ${Math.round(mph * 1.60934)} km/h`;
  return `${to} ${Math.round(mph)} mph`;
}

function category(knots) {
  if (knots >= 137) return 5;
  if (knots >= 113) return 4;
  if (knots >= 96) return 3;
  if (knots >= 83) return 2;
  return 1;
}

function stamp(ms) {
  return Number.isFinite(ms)
    ? new Date(ms).toLocaleString('en-US', {
        weekday: 'short',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '–';
}

/** The text inside the product's <pre>, without its tags, WMO header and Spanish link. */
function productText(html) {
  const match = /<pre[^>]*>([\s\S]*?)<\/pre>/i.exec(html);
  if (!match) return '';
  const plain = match[1]
    .replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
  const lines = plain.split('\n').map((l) => l.replace(/\s+$/, ''));
  const start = lines.findIndex(
    (l, i) => i > 0 && l !== '' && !/^\d{3}$/.test(l) && !/^[A-Z]{4}\d\d [A-Z]{4} \d{6}/.test(l),
  );
  return lines
    .slice(Math.max(0, start))
    .filter((l, i, all) => !(l.trim() === '' && all[i - 1]?.trim() === ''))
    .join('\n')
    .trim();
}

async function getText(url) {
  if (texts.has(url)) return texts.get(url);
  const res = await dash.fetch(url, { cache: 600 });
  if (!res.ok) throw new Error(`The Hurricane Center answered ${res.status}.`);
  const text = productText(await res.text());
  if (texts.size > 12) texts.clear();
  texts.set(url, text);
  return text;
}

async function load() {
  problem = '';
  texts.clear();
  try {
    const res = await dash.fetch(`${NHC}/CurrentStorms.json`, { cache: 600 });
    if (!res.ok) throw new Error(`The Hurricane Center answered ${res.status}.`);
    /** @type {any} */
    const json = await res.json();
    storms = (Array.isArray(json?.activeStorms) ? json.activeStorms : [])
      .map((s) => ({
        id: String(s?.id ?? ''),
        name: String(s?.name ?? ''),
        kind: String(s?.classification ?? ''),
        knots: Number(s?.intensity),
        pressure: Number(s?.pressure),
        dir: Number(s?.movementDir),
        mph: Number(s?.movementSpeed),
        lat: Number(s?.latitudeNumeric ?? s?.latitude_numeric),
        lon: Number(s?.longitudeNumeric ?? s?.longitude_numeric),
        where: [s?.latitude, s?.longitude].filter((v) => typeof v === 'string').join(' '),
        updated: Date.parse(String(s?.lastUpdate ?? '')),
        adv: String(s?.publicAdvisory?.advNum ?? ''),
        issued: Date.parse(String(s?.publicAdvisory?.issuance ?? '')),
        advisory: String(s?.publicAdvisory?.url ?? ''),
        discussion: String(s?.forecastDiscussion?.url ?? ''),
        graphics: String(s?.forecastGraphics?.url ?? ''),
        warnings: Boolean(s?.windWatchesWarnings),
        surge: Boolean(s?.stormSurgeWatchWarningGIS),
      }))
      .filter((s) => s.id && s.name)
      .sort((a, b) => (b.knots || 0) - (a.knots || 0));
    if (!storms.some((s) => s.id === picked)) picked = storms[0]?.id ?? '';
    $('updated').textContent = `Checked ${stamp(Date.now())}`;
  } catch (err) {
    dash.log('storm desk failed:', err?.code ?? String(err));
    problem =
      err?.name === 'DashError'
        ? `Could not reach the Hurricane Center (${err.code}).`
        : String(err?.message ?? 'The Hurricane Center sent something unexpected.');
  }
  await render();
}

function xy(lat, lon) {
  return [((lon - LON0) / (LON1 - LON0)) * 600, ((LAT0 - lat) / LAT0) * 200];
}

function drawMap() {
  map.replaceChildren();
  for (let lon = -160; lon <= -20; lon += 20) {
    const [x] = xy(0, lon);
    map.append(
      svg('line', { class: 'grid', x1: x, x2: x, y1: 0, y2: 200 }),
      svg('text', { class: 'gridlabel', x: x + 3, y: 196 }, `${-lon}°W`),
    );
  }
  for (let lat = 10; lat <= 50; lat += 10) {
    const [, y] = xy(lat, LON0);
    map.append(
      svg('line', { class: 'grid', x1: 0, x2: 600, y1: y, y2: y }),
      svg('text', { class: 'gridlabel', x: 3, y: y - 3 }, `${lat}°N`),
    );
  }
  map.append(
    svg('text', { class: 'basin', x: 470, y: 24 }, 'Atlantic'),
    svg('text', { class: 'basin', x: 120, y: 24 }, 'Pacific'),
  );
  const placed = storms.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon));
  if (placed.length === 0) {
    map.append(
      svg(
        'text',
        { class: 'quiet', x: 300, y: 110, 'text-anchor': 'middle' },
        problem ? '' : 'No active tropical cyclones',
      ),
    );
  }
  for (const s of placed) {
    const [x, y] = xy(s.lat, s.lon);
    if (Number.isFinite(s.dir) && s.mph > 0) {
      const a = (s.dir * Math.PI) / 180;
      const len = 10 + Math.min(20, s.mph);
      map.append(
        svg('line', {
          class: 'arrow',
          x1: x.toFixed(1),
          y1: y.toFixed(1),
          x2: (x + Math.sin(a) * len).toFixed(1),
          y2: (y - Math.cos(a) * len).toFixed(1),
        }),
      );
    }
    const dot = svg('circle', {
      class: `storm ${s.kind}${s.id === picked ? ' picked' : ''}`,
      cx: x.toFixed(1),
      cy: y.toFixed(1),
      r: s.kind === 'HU' ? 8 : 6,
      tabindex: 0,
      role: 'button',
      'aria-label': `${KINDS[s.kind] ?? s.kind} ${s.name}`,
    });
    dot.addEventListener('click', () => pick(s.id));
    dot.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') pick(s.id);
    });
    map.append(dot, svg('text', { class: 'label', x: x + 11, y: y + 4 }, s.name));
  }
  map.setAttribute('aria-label', `Map of ${placed.length} active tropical cyclones`);
}

function drawNames() {
  const box = $('names');
  const items = storms.length
    ? storms.map((s) => ({ key: s.id, name: s.name, on: s.id === picked }))
    : OUTLOOKS.map((o) => ({ key: o.key, name: o.name, on: o.key === outlook }));
  box.replaceChildren(
    ...items.map((i) => {
      const b = /** @type {HTMLButtonElement} */ (el('button', '', i.name));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(i.on));
      b.addEventListener('click', () => {
        if (storms.length) pick(i.key);
        else {
          outlook = i.key;
          void render();
        }
      });
      return b;
    }),
  );
}

function fact(name, value, warn = false) {
  const d = el('div');
  d.append(el('dt', '', name), el('dd', warn ? 'warn' : '', value));
  return d;
}

function link(name, url) {
  const b = /** @type {HTMLButtonElement} */ (el('button', '', name));
  b.type = 'button';
  b.addEventListener('click', () => void dash.openLink(url));
  return b;
}

async function drawDetail() {
  const facts = $('facts');
  const links = $('links');
  const text = $('text');
  const s = storms.find((x) => x.id === picked);
  let url;
  if (s) {
    const kind = KINDS[s.kind] ?? s.kind;
    const cat =
      s.kind === 'HU' && Number.isFinite(s.knots) ? ` · Category ${category(s.knots)}` : '';
    $('heading').textContent = `${kind} ${s.name}${cat}`;
    facts.replaceChildren(
      fact('Wind', speed(s.knots)),
      fact('Pressure', Number.isFinite(s.pressure) ? `${Math.round(s.pressure)} mb` : '–'),
      fact('Moving', moving(s.dir, s.mph)),
      fact('Position', s.where || '–'),
      fact(
        'Advisory',
        s.adv ? `#${Number.parseInt(s.adv, 10) || s.adv} · ${stamp(s.issued)}` : '–',
      ),
      fact(
        'Watches',
        s.warnings || s.surge ? `Yes${s.surge ? ', incl. surge' : ''}` : 'None',
        s.warnings || s.surge,
      ),
    );
    links.replaceChildren(
      ...[
        ['Advisory', s.advisory],
        ['Discussion', s.discussion],
        ['Graphics', s.graphics],
      ]
        .filter(([, u]) => u.startsWith('https://'))
        .map(([n, u]) => link(n, u)),
    );
    url = s.advisory.startsWith(`${NHC}/`) ? s.advisory : '';
    if (!url) text.textContent = 'The advisory text is on the Hurricane Center website.';
  } else {
    const o = OUTLOOKS.find((x) => x.key === outlook) ?? OUTLOOKS[0];
    $('heading').textContent = problem ? 'Storm desk' : `No active storms · ${o.name}`;
    facts.replaceChildren();
    links.replaceChildren(link('Outlook page', o.url));
    url = problem ? '' : o.url;
    if (problem) text.textContent = problem;
  }
  if (!url) return;
  if (!texts.has(url)) text.textContent = 'Loading the text…';
  try {
    const body = await getText(url);
    const now = storms.length
      ? (storms.find((x) => x.id === picked)?.advisory ?? '')
      : (OUTLOOKS.find((x) => x.key === outlook)?.url ?? '');
    if (url === now) text.textContent = body || 'The product has no text right now.';
  } catch (err) {
    dash.log('product text failed:', err?.code ?? String(err));
    text.textContent =
      err?.name === 'DashError'
        ? `Could not load the text (${err.code}).`
        : String(err?.message ?? 'Could not load the text.');
  }
}

function pick(id) {
  picked = id;
  void render();
}

async function render() {
  drawMap();
  drawNames();
  await drawDetail();
}

dash.refresh(900, load);
dash.onProps(() => void render());
