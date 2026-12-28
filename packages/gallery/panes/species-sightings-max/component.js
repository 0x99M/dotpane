// Explores GBIF's open records near a place (keyless, CC0 and CC BY only): the top species and
// sightings by month over 12 months, and the latest sightings with photos whose licence allows.
const API = 'https://api.gbif.org/v1';
const LIMIT = 30;
const DAY = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const GROUPS = {
  Aves: 'Bird',
  Insecta: 'Insect',
  Magnoliopsida: 'Plant',
  Liliopsida: 'Plant',
  Pinopsida: 'Plant',
  Polypodiopsida: 'Fern',
  Bryopsida: 'Moss',
  Mammalia: 'Mammal',
  Reptilia: 'Reptile',
  Amphibia: 'Amphibian',
  Actinopterygii: 'Fish',
  Arachnida: 'Spider',
  Gastropoda: 'Snail',
  Agaricomycetes: 'Fungus',
  Lecanoromycetes: 'Lichen',
  Leotiomycetes: 'Fungus',
  Sordariomycetes: 'Fungus',
  Pucciniomycetes: 'Fungus',
  Dothideomycetes: 'Fungus',
  Malacostraca: 'Crustacean',
  Chilopoda: 'Centipede',
  Diplopoda: 'Millipede',
};
const SVG = 'http://www.w3.org/2000/svg';
const topEl = document.getElementById('top');
const months = document.getElementById('months');
const list = document.getElementById('list');
const note = document.getElementById('note');
const allButton = document.getElementById('all');

class Problem extends Error {}

const state = {
  top: [],
  monthCounts: new Map(),
  total: 0,
  /** speciesKey → [common name, scientific name], kept in storage */
  names: /** @type {Record<string, string[]>} */ ({}),
  /** '' for all species, or a speciesKey */
  species: '',
  /** query → last known result count, to find the newest page */
  counts: new Map(),
  rows: [],
};

function num(value, fallback, lo, hi) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
}

function place() {
  return {
    name: String(dash.props.placeName ?? '').trim() || 'your place',
    lat: num(dash.props.latitude, 51.5074, -90, 90),
    lon: num(dash.props.longitude, -0.1278, -180, 180),
    km: Math.round(num(dash.props.radiusKm, 10, 1, 100)),
  };
}

function day(time) {
  return new Date(time).toISOString().slice(0, 10);
}

/** The first day of the month eleven months ago, so each calendar month appears once. */
function yearStart() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1)).getTime();
}

function search(p, extra) {
  const q = new URLSearchParams({
    geo_distance: `${p.lat.toFixed(4)},${p.lon.toFixed(4)},${p.km}km`,
    occurrenceStatus: 'PRESENT',
    ...extra,
  });
  q.append('license', 'CC0_1_0');
  q.append('license', 'CC_BY_4_0');
  return `${API}/occurrence/search?${q}`;
}

async function get(url) {
  const res = await dash.fetch(url, { cache: 3600 });
  if (res.status === 429) throw new Problem('GBIF is busy. Trying again in an hour.');
  if (!res.ok) throw new Problem(`GBIF answered ${res.status}. Trying again in an hour.`);
  return /** @type {any} */ (await res.json());
}

async function loadFacets(p) {
  const json = await get(
    search(p, {
      eventDate: `${day(yearStart())},${day(Date.now())}`,
      limit: '0',
      facet: 'speciesKey',
      'speciesKey.facetLimit': '8',
      'month.facetLimit': '12',
    }) + '&facet=month',
  );
  state.total = Number(json?.count) || 0;
  const facets = Array.isArray(json?.facets) ? json.facets : [];
  const counts = (field) => facets.find((f) => f?.field === field)?.counts ?? [];
  state.top = counts('SPECIES_KEY')
    .map((c) => ({ key: String(c?.name ?? ''), count: Number(c?.count) }))
    .filter((c) => /^\d+$/.test(c.key) && Number.isFinite(c.count));
  state.monthCounts = new Map(counts('MONTH').map((c) => [Number(c?.name), Number(c?.count) || 0]));
  await loadNames(state.top.map((t) => t.key));
}

async function loadNames(keys) {
  const missing = keys.filter((k) => !state.names[k]);
  if (missing.length === 0) return;
  await Promise.all(
    missing.map(async (key) => {
      try {
        const res = await dash.fetch(`${API}/species/${key}`, { cache: 3600 });
        if (!res.ok) return;
        /** @type {any} */
        const s = await res.json();
        const sci = String(s?.canonicalName || s?.species || s?.scientificName || '').trim();
        state.names[key] = [String(s?.vernacularName ?? '').trim(), sci];
      } catch (err) {
        dash.log('species name failed:', err?.code ?? err);
      }
    }),
  );
  // Keep the newest 60 names so storage stays small.
  const entries = Object.entries(state.names).slice(-60);
  state.names = Object.fromEntries(entries);
  dash.storage
    .set('names', state.names)
    .catch((err) => dash.log('could not save names:', err?.code ?? err));
}

/** GBIF can't sort by date but returns older records first, so read the last page. */
async function loadRecent(p) {
  const extra = {
    eventDate: `${day(state.species ? yearStart() : Date.now() - 30 * DAY)},${day(Date.now())}`,
    limit: String(LIMIT),
  };
  if (state.species) extra.speciesKey = state.species;
  const key = JSON.stringify(extra);
  const known = state.counts.get(key) ?? 0;
  let offset = Math.max(0, Math.min(known - LIMIT, 99970));
  let json = await get(search(p, { ...extra, offset: String(offset) }));
  const count = Number(json?.count) || 0;
  if (count > offset + LIMIT + 20 || (offset > 0 && count <= offset)) {
    offset = Math.max(0, Math.min(count - LIMIT, 99970));
    json = await get(search(p, { ...extra, offset: String(offset) }));
  }
  state.counts.set(key, count);
  state.rows = (Array.isArray(json?.results) ? json.results : [])
    .map(record)
    .filter((r) => r.key && Number.isFinite(r.time))
    .sort((a, b) => b.time - a.time);
}

function licence(url) {
  const u = String(url ?? '');
  if (u.includes('publicdomain/zero')) return 'CC0';
  if (/\/licenses\/by\/\d/.test(u)) return 'CC BY';
  return '';
}

/** The first photo whose own licence is CC0 or CC BY, if any. */
function photo(media) {
  for (const m of Array.isArray(media) ? media : []) {
    const lic = licence(m?.license);
    let src = String(m?.identifier ?? '');
    if (m?.type !== 'StillImage' || !lic || !src.startsWith('https://')) continue;
    if (src.startsWith('https://inaturalist-open-data.'))
      src = src.replace('/original.', '/medium.');
    return { src, credit: `Photo: ${String(m?.creator || m?.rightsHolder || 'unknown')} · ${lic}` };
  }
  return null;
}

function record(r) {
  const t = Date.parse(String(r?.eventDate ?? '').split('/')[0]);
  return {
    key: String(r?.key ?? ''),
    name: String(r?.species || r?.scientificName || 'Unknown species'),
    common: state.names[String(r?.speciesKey ?? '')]?.[0] ?? '',
    group: GROUPS[r?.class] ?? String(r?.class || r?.kingdom || ''),
    time: t,
    who: String(r?.recordedBy || r?.rightsHolder || '').trim(),
    licence: licence(r?.license) === 'CC BY' ? 'CC BY 4.0' : licence(r?.license),
    dataset: String(r?.datasetName ?? '').trim(),
    photo: photo(r?.media),
  };
}

function ago(time) {
  const days = Math.floor((Date.now() - time) / DAY);
  if (days < 1) return 'today';
  if (days < 2) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return days < 60 ? `${Math.round(days / 7)} weeks ago` : `${Math.round(days / 30)} months ago`;
}

function renderTop() {
  const p = place();
  document.getElementById('title').textContent = `Near ${p.name}`;
  document.getElementById('total').textContent =
    `${state.total.toLocaleString('en-GB')} open sightings in 12 months · ${p.km} km`;
  const max = Math.max(1, ...state.top.map((t) => t.count));
  topEl.replaceChildren(
    ...state.top.map((t) => {
      const [common, sci] = state.names[t.key] ?? ['', ''];
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(state.species === t.key));
      b.innerHTML =
        '<span class="common"></span><span class="n"></span><span class="sci"></span><span class="bar"></span>';
      const [c, n, s, bar] = b.children;
      c.textContent = common || sci || `Species ${t.key}`;
      n.textContent = t.count.toLocaleString('en-GB');
      s.textContent = common ? sci : '';
      /** @type {HTMLElement} */ (bar).style.width = `${Math.max(2, (t.count / max) * 90)}%`;
      b.addEventListener('click', () => choose(state.species === t.key ? '' : t.key));
      li.append(b);
      return li;
    }),
  );
}

function renderMonths() {
  months.replaceChildren();
  const now = new Date();
  const order = Array.from({ length: 12 }, (_, i) => (now.getUTCMonth() + 1 + i) % 12);
  const values = order.map((m) => state.monthCounts.get(m + 1) ?? 0);
  const max = Math.max(1, ...values);
  order.forEach((m, i) => {
    const h = (values[i] / max) * 52;
    const bar = document.createElementNS(SVG, 'rect');
    bar.setAttribute('class', i === 11 ? 'mbar now' : 'mbar');
    bar.setAttribute('x', String(i * 20 + 3));
    bar.setAttribute('y', String(56 - h));
    bar.setAttribute('width', '14');
    bar.setAttribute('height', String(Math.max(h, 0.5)));
    const title = document.createElementNS(SVG, 'title');
    title.textContent = `${MONTHS[m]}: ${values[i].toLocaleString('en-GB')}`;
    bar.append(title);
    const label = document.createElementNS(SVG, 'text');
    label.setAttribute('class', 'mlabel');
    label.setAttribute('x', String(i * 20 + 10));
    label.setAttribute('y', '67');
    label.setAttribute('text-anchor', 'middle');
    label.textContent = MONTHS[m];
    months.append(bar, label);
  });
  const best = order[values.indexOf(Math.max(...values))];
  months.setAttribute(
    'aria-label',
    `Sightings by month over the last 12 months; the busiest was ${MONTHS[best]}`,
  );
}

function renderList() {
  const [common, sci] = state.names[state.species] ?? ['', ''];
  document.getElementById('list-title').textContent = state.species
    ? `Latest: ${common || sci || 'this species'}`
    : 'Latest sightings · 30 days';
  allButton.hidden = !state.species;
  list.replaceChildren(
    ...state.rows.map((r) => {
      const li = document.createElement('li');
      if (r.photo) {
        const img = document.createElement('img');
        img.className = 'thumb';
        img.src = r.photo.src;
        img.alt = `Photo of ${r.common || r.name}`;
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        li.append(img);
      } else {
        const ph = document.createElement('span');
        ph.className = 'thumb';
        ph.textContent = r.group ? r.group.slice(0, 6) : 'No photo';
        li.append(ph);
      }
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = r.common ? `${r.common} · ${r.name}` : r.name;
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.textContent = [r.group, ago(r.time), r.who && `by ${r.who}`].filter(Boolean).join(' · ');
      const src = document.createElement('span');
      src.className = 'meta';
      src.textContent = [r.licence, r.dataset].filter(Boolean).join(' · ');
      li.append(name, meta, src);
      if (r.photo) {
        const credit = document.createElement('span');
        credit.className = 'photo';
        credit.textContent = r.photo.credit;
        li.append(credit);
      }
      return li;
    }),
  );
  if (state.rows.length === 0 && !note.textContent)
    note.textContent = state.species
      ? 'No open sightings of this species here in 12 months.'
      : 'No open sightings here in the last 30 days.';
}

function render() {
  renderTop();
  renderMonths();
  renderList();
}

async function load() {
  const p = place();
  note.textContent = '';
  try {
    await loadFacets(p);
    await loadRecent(p);
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('GBIF call failed:', err?.code ?? err);
      note.textContent = 'Could not reach GBIF.';
    }
  }
  render();
}

async function choose(key) {
  state.species = key;
  note.textContent = 'Loading…';
  renderTop();
  renderList();
  try {
    await loadRecent(place());
    note.textContent = '';
  } catch (err) {
    note.textContent = err instanceof Problem ? err.message : 'Could not reach GBIF.';
  }
  renderList();
}

allButton.addEventListener('click', () => void choose(''));

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('names');
    if (saved && typeof saved === 'object' && !Array.isArray(saved))
      for (const [k, v] of Object.entries(saved))
        if (Array.isArray(v) && v.length === 2) state.names[k] = v.map((x) => String(x));
  } catch (err) {
    dash.log('could not read names:', err?.code ?? err);
  }
  dash.refresh(3600, load);
}

dash.onProps(() => {
  state.counts.clear();
  state.species = '';
  void load();
});
void start();
