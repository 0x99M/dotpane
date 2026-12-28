// Lists the latest wildlife and plant sightings near a place from GBIF (keyless, CC0 and CC BY
// records only), newest first, with who recorded each one and its licence.
const LIMIT = 40;
const DAY = 86400000;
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
const list = document.getElementById('list');
const note = document.getElementById('note');
let knownCount = 0;

class Problem extends Error {}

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

function query(p, offset) {
  // Whole days keep the URL the same all day, so the server-side cache can answer.
  const q = new URLSearchParams({
    geo_distance: `${p.lat.toFixed(4)},${p.lon.toFixed(4)},${p.km}km`,
    eventDate: `${day(Date.now() - 30 * DAY)},${day(Date.now())}`,
    occurrenceStatus: 'PRESENT',
    limit: String(LIMIT),
    offset: String(offset),
  });
  q.append('license', 'CC0_1_0');
  q.append('license', 'CC_BY_4_0');
  return `https://api.gbif.org/v1/occurrence/search?${q}`;
}

async function get(url) {
  const res = await dash.fetch(url, { cache: 3600 });
  if (res.status === 429) throw new Problem('GBIF is busy. Trying again in an hour.');
  if (!res.ok) throw new Problem(`GBIF answered ${res.status}. Trying again in an hour.`);
  return /** @type {any} */ (await res.json());
}

/** GBIF can't sort by date but returns older records first, so read the last page. */
async function newest(p) {
  let offset = Math.max(0, Math.min(knownCount - LIMIT, 99960));
  let json = await get(query(p, offset));
  const count = Number(json?.count) || 0;
  if (count > offset + LIMIT + 20 || (offset > 0 && count <= offset)) {
    offset = Math.max(0, Math.min(count - LIMIT, 99960));
    json = await get(query(p, offset));
  }
  knownCount = count;
  return { count, results: Array.isArray(json?.results) ? json.results : [] };
}

function when(value) {
  const t = Date.parse(String(value ?? '').split('/')[0]);
  return Number.isFinite(t) ? t : NaN;
}

function ago(time) {
  const days = Math.floor((Date.now() - time) / DAY);
  if (days < 1) return 'today';
  if (days < 2) return 'yesterday';
  return days < 14 ? `${days} days ago` : `${Math.round(days / 7)} weeks ago`;
}

function licence(url) {
  const u = String(url ?? '');
  if (u.includes('publicdomain/zero')) return 'CC0';
  if (u.includes('/licenses/by/')) return 'CC BY 4.0';
  return '';
}

function record(r) {
  return {
    key: String(r?.key ?? ''),
    name: String(r?.vernacularName || r?.species || r?.scientificName || 'Unknown species'),
    group: GROUPS[r?.class] ?? String(r?.class || r?.kingdom || ''),
    time: when(r?.eventDate),
    who: String(r?.recordedBy || r?.rightsHolder || '').trim(),
    dataset: String(r?.datasetName ?? '').trim(),
    licence: licence(r?.license),
  };
}

async function load() {
  const p = place();
  document.getElementById('title').textContent = `Sightings near ${p.name}`;
  try {
    const { count, results } = await newest(p);
    const rows = results
      .map(record)
      .filter((r) => r.key && Number.isFinite(r.time))
      .sort((a, b) => b.time - a.time);
    document.getElementById('count').textContent =
      `${count.toLocaleString('en-GB')} in 30 days · ${p.km} km`;
    note.textContent =
      rows.length === 0 ? `No open sightings within ${p.km} km in the last 30 days.` : '';
    list.replaceChildren(
      ...rows.map((r) => {
        const li = document.createElement('li');
        li.innerHTML =
          '<span class="name"></span><span class="group"></span><span class="meta"></span>';
        const [name, group, meta] = li.children;
        name.textContent = r.name;
        if (r.group) group.textContent = r.group;
        else group.remove();
        meta.textContent = [ago(r.time), r.who && `by ${r.who}`, r.licence, r.dataset]
          .filter(Boolean)
          .join(' · ');
        return li;
      }),
    );
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('GBIF call failed:', err?.code ?? err);
      note.textContent = 'Could not reach GBIF.';
    }
  }
}

dash.refresh(3600, load);
dash.onProps(() => {
  knownCount = 0;
  void load();
});
