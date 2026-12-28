// A five-day pollen grid for a place by type and by plant on Google's Universal Pollen Index, with
// each plant's photo, family and season, from the Google Maps Platform Pollen API (user's key).
const API = 'https://pollen.googleapis.com/v1/forecast:lookup';
const $ = (id) => document.getElementById(id);

/** @type {any[]} */
let days = [];
/** @type {Map<string, any>} */
let plants = new Map();
let picked = '';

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

function num(v, fallback, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

/** Google sends colours as 0–1 floats and leaves out zero channels; ink text on light fills. */
function paint(cell, color) {
  if (!color || typeof color !== 'object') return;
  const [r, g, b] = [color.red, color.green, color.blue].map((v) =>
    Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 255),
  );
  cell.style.background = `rgb(${r}, ${g}, ${b})`;
  cell.style.color = 0.299 * r + 0.587 * g + 0.114 * b > 140 ? '#1a1c1f' : '#fff';
}

function dayName(d, i) {
  if (!d || !Number.isFinite(d.year)) return `Day ${i + 1}`;
  const date = new Date(Date.UTC(d.year, d.month - 1, d.day));
  return i === 0
    ? 'Today'
    : date.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
}

async function load() {
  const lat = num(dash.props.latitude, 51.5074, -90, 90);
  const lon = num(dash.props.longitude, -0.1278, -180, 180);
  $('place').textContent = String(dash.props.place ?? '').trim() || 'Pollen week';
  const url =
    `${API}?key={{secrets.GOOGLE_POLLEN_API_KEY}}&location.latitude=${lat.toFixed(4)}` +
    `&location.longitude=${lon.toFixed(4)}&days=5&pageSize=5&languageCode=en`;
  try {
    const res = await dash.fetch(url, { cache: 3600 });
    /** @type {any} */
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const said = String(json?.error?.message ?? '').slice(0, 140);
      throw new Error(`Google answered ${res.status}${said ? `: ${said}` : '.'}`);
    }
    days = Array.isArray(json?.dailyInfo) ? json.dailyInfo.slice(0, 5) : [];
    if (days.length === 0) throw new Error('Google has no pollen forecast for this place.');
    plants = new Map();
    for (const d of days)
      for (const p of Array.isArray(d?.plantInfo) ? d.plantInfo : []) {
        const code = String(p?.code ?? '');
        if (!code) continue;
        const known = plants.get(code) ?? { code, name: String(p.displayName ?? code), max: -1 };
        if (p.plantDescription && !known.about) known.about = p.plantDescription;
        const v = Number(p?.indexInfo?.value);
        if (Number.isFinite(v)) known.max = Math.max(known.max, v);
        plants.set(code, known);
      }
    if (!plants.has(picked)) {
      const top = [...plants.values()].sort((a, b) => b.max - a.max)[0];
      picked = top?.code ?? '';
    }
    say('');
    render();
  } catch (err) {
    dash.log('pollen week failed:', err?.code ?? String(err));
    say(
      err?.name === 'DashError'
        ? `Could not reach Google (${err.code}).`
        : String(err?.message ?? 'Google sent something unexpected.'),
    );
  }
}

function cellFor(info) {
  const td = el('td');
  const v = Number(info?.indexInfo?.value);
  if (Number.isFinite(v)) {
    td.textContent = String(v);
    td.title = String(info.indexInfo.category ?? '');
    paint(td, info.indexInfo.color);
  } else {
    td.textContent = '–';
    td.title = info?.inSeason === false ? 'Out of season' : 'No index';
  }
  return td;
}

function row(name, cls, list, code) {
  const tr = el('tr', cls);
  const head = el('td', 'row');
  const b = /** @type {HTMLButtonElement} */ (el('button', '', name));
  b.type = 'button';
  if (code) {
    b.setAttribute('aria-current', String(code === picked));
    b.addEventListener('click', () => {
      picked = code;
      render();
    });
  } else b.disabled = true;
  head.append(b);
  tr.append(head, ...list.map(cellFor));
  return tr;
}

function render() {
  $('days').replaceChildren(
    el('th', '', ''),
    ...days.map((d, i) => el('th', '', dayName(d?.date, i))),
  );
  const typeCodes = [];
  for (const d of days)
    for (const t of Array.isArray(d?.pollenTypeInfo) ? d.pollenTypeInfo : [])
      if (t?.code && !typeCodes.some((x) => x.code === t.code))
        typeCodes.push({ code: t.code, name: String(t.displayName ?? t.code) });
  const find = (list, code) =>
    Array.isArray(list) ? list.find((x) => x?.code === code) : undefined;
  const rows = typeCodes.map((t) =>
    row(
      t.name,
      'type',
      days.map((d) => find(d?.pollenTypeInfo, t.code)),
      '',
    ),
  );
  const gap = el('tr', 'gap');
  gap.append(el('td'));
  const plantRows = [...plants.values()]
    .sort((a, b) => b.max - a.max || a.name.localeCompare(b.name))
    .map((p) =>
      row(
        p.name,
        'plant',
        days.map((d) => find(d?.plantInfo, p.code)),
        p.code,
      ),
    );
  $('rows').replaceChildren(...rows, gap, ...plantRows);
  drawPlant();
}

function drawPlant() {
  const p = plants.get(picked);
  const photo = /** @type {HTMLImageElement} */ ($('photo'));
  const facts = $('facts');
  if (!p) {
    $('plantName').textContent = 'Pick a plant';
    photo.hidden = true;
    facts.replaceChildren();
    return;
  }
  $('plantName').textContent = p.name;
  const a = p.about ?? {};
  const pic = String(a.pictureCloseup ?? a.picture ?? '');
  if (pic.startsWith('https://')) {
    photo.src = pic;
    photo.alt = `${p.name} close up`;
    photo.hidden = false;
  } else photo.hidden = true;
  const typeName = { TREE: 'Tree', GRASS: 'Grass', WEED: 'Weed' }[String(a.type ?? '')] ?? '';
  const list = [
    ['Type', typeName],
    ['Family', a.family],
    ['Season', a.season],
    ['Shape', a.specialShapes],
    ['Colours', a.specialColors],
    ['Highest this week', p.max >= 0 ? `${p.max} of 5` : 'No index this week'],
  ].filter(([, v]) => typeof v === 'string' && v && v !== 'None');
  facts.replaceChildren(
    ...list.flatMap(([k, v]) => [el('dt', '', String(k)), el('dd', '', String(v))]),
  );
}

dash.refresh(10800, load);
dash.onProps(load);
