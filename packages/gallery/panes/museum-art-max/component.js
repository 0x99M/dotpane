// Browse The Met's open-access collection with its keyless API: one search call for up to 100
// results (highlights when there are no search words), then one object call per artwork you look
// at, all cached for an hour. Works under copyright are skipped. Favourites live in dash.storage.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const API = 'https://collectionapi.metmuseum.org/public/collection';
const DEPTS = {
  'American Decorative Arts': 1,
  'Ancient West Asian Art': 3,
  'Arms and Armor': 4,
  'Arts of Africa, Oceania, and the Americas': 5,
  'Asian Art': 6,
  'The Cloisters': 7,
  'The Costume Institute': 8,
  'Drawings and Prints': 9,
  'Egyptian Art': 10,
  'European Paintings': 11,
  'European Sculpture and Decorative Arts': 12,
  'Greek and Roman Art': 13,
  'Islamic Art': 14,
  'The Robert Lehman Collection': 15,
  'Medieval Art': 17,
  'Musical Instruments': 18,
  Photographs: 19,
  'Modern Art': 21,
};
const MAX_FAVS = 60;
const fmt = new Intl.NumberFormat('en');
let ids = [];
let total = 0;
let index = 0;
let current = null;
let favs = [];
let busy = 0;
let day = '';

function today() {
  const d = new Date();
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function seed(text) {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { cache: 3600 });
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

function fail(err) {
  say(
    err?.status
      ? `The Met answered ${String(err.status)} — try again later.`
      : `Could not reach The Met (${String(err?.code ?? 'error')}).`,
  );
}

function slim(o) {
  return {
    id: Number(o.objectID),
    image: String(o.primaryImageSmall ?? ''),
    title: String(o.title || 'Untitled'),
    artist: String(o.artistDisplayName || o.culture || ''),
    date: String(o.objectDate ?? ''),
    url: String(
      o.objectURL || `https://www.metmuseum.org/art/collection/search/${String(o.objectID)}`,
    ),
  };
}

function show(art, full) {
  current = art;
  $('img').hidden = !art.image.startsWith('https://');
  if (art.image.startsWith('https://')) $('img').src = art.image;
  $('img').alt = `${art.title}${art.artist ? ` by ${art.artist}` : ''}`;
  $('title').textContent = art.title;
  $('artist').textContent = art.artist || 'Unknown artist';
  $('bio').textContent = String(full?.artistDisplayBio ?? '');
  const facts = [
    ['Date', art.date],
    ['Medium', full?.medium],
    ['Size', full?.dimensions],
    ['Department', full?.department],
    ['On view', full?.GalleryNumber ? `Gallery ${String(full.GalleryNumber)}` : ''],
    ['Credit', full?.creditLine],
  ].filter(([, v]) => v);
  $('facts').replaceChildren(
    ...facts.flatMap(([k, v]) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = String(v);
      return [dt, dd];
    }),
  );
  $('link').href = art.url;
  favButton();
  say('');
}

function favButton() {
  const kept = Boolean(current) && favs.some((f) => f.id === current.id);
  $('fav').setAttribute('aria-pressed', String(kept));
  $('fav').textContent = kept ? '♥ Kept' : '♡ Keep';
}

/** Shows the result at `index`, skipping forward or back past works without an open image. */
async function showAt(dir = 1) {
  if (ids.length === 0) return;
  const mine = ++busy;
  say('Loading…');
  for (let tries = 0; tries < 6; tries++) {
    index = (index + ids.length) % ids.length;
    const o = await get(`/v1/objects/${encodeURIComponent(String(ids[index]))}`).catch(() => null);
    if (mine !== busy) return;
    if (o?.isPublicDomain && String(o.primaryImageSmall ?? '').startsWith('https://')) {
      $('count').textContent =
        `${fmt.format(index + 1)} of ${fmt.format(ids.length)}${total > ids.length ? ` (${fmt.format(total)} found)` : ''}`;
      return show(slim(o), o);
    }
    index += dir;
  }
  say('These works are not open access. Try the next ones.');
}

async function search() {
  const q = String($('q').value).trim();
  const dept = DEPTS[String($('dept').value)];
  const params = new URLSearchParams({ hasImages: 'true', limit: '100' });
  if (q) params.set('q', q);
  else params.set('isHighlight', 'true');
  if (dept) params.set('departmentId', String(dept));
  try {
    const found = await get(`/v1.1/search?${params.toString()}`);
    ids = Array.isArray(found?.objectIDs) ? found.objectIDs : [];
    total = Number(found?.total) || ids.length;
    if (ids.length === 0) {
      $('count').textContent = '';
      $('img').hidden = true;
      return say(q ? `Nothing with an image matches “${q}”.` : 'Nothing found in this department.');
    }
    // Start at a different place each day, so the highlights change.
    index = seed(`${today()}${q}${String(dept ?? '')}`) % ids.length;
    await showAt(1);
  } catch (err) {
    fail(err);
  }
}

function renderFavs() {
  $('favs-title').textContent = `Favourites · ${String(favs.length)}`;
  $('favs').replaceChildren(
    ...favs.map((f) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.title = `${f.title}${f.artist ? ` — ${f.artist}` : ''}`;
      const img = document.createElement('img');
      img.alt = f.title;
      if (String(f.image).startsWith('https://')) img.src = f.image;
      b.append(img);
      b.addEventListener('click', () => {
        busy += 1;
        $('count').textContent = 'From your favourites';
        show(f, null);
        get(`/v1/objects/${String(f.id)}`)
          .then((o) => {
            if (current?.id === f.id && o) show(slim(o), o);
          })
          .catch(() => undefined);
      });
      li.append(b);
      return li;
    }),
  );
  if (favs.length === 0) {
    const li = document.createElement('li');
    li.className = 'small';
    li.textContent = 'Press Keep on a work you like to save it here.';
    $('favs').append(li);
  }
}

function fromProps() {
  $('q').value = String(dash.props.query ?? '');
  $('dept').value = String(dash.props.department ?? 'Any department');
  void search();
}

async function tick() {
  // Once a day, start again from that day's place in the results.
  if (day === today()) return;
  day = today();
  await search();
}

$('dept').replaceChildren(
  ...['Any department', ...Object.keys(DEPTS)].map((name) => {
    const o = document.createElement('option');
    o.value = name;
    o.textContent = name;
    return o;
  }),
);
$('q').value = String(dash.props.query ?? '');
$('dept').value = String(dash.props.department ?? 'Any department');
$('search').addEventListener('submit', (e) => {
  e.preventDefault();
  void search();
});
$('prev').addEventListener('click', () => {
  index -= 1;
  void showAt(-1);
});
$('next').addEventListener('click', () => {
  index += 1;
  void showAt(1);
});
$('fav').addEventListener('click', async () => {
  if (!current) return;
  const kept = favs.some((f) => f.id === current.id);
  favs = kept ? favs.filter((f) => f.id !== current.id) : [current, ...favs].slice(0, MAX_FAVS);
  favButton();
  renderFavs();
  await dash.storage.set('favs', favs).catch((err) => {
    $('favs-title').textContent = `Favourites · not saved (${String(err?.code ?? 'error')})`;
  });
});

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('favs');
    if (Array.isArray(saved)) favs = saved.filter((f) => f && Number.isFinite(f.id));
  } catch {
    // no favourites yet
  }
  renderFavs();
  dash.refresh(3600, tick);
}

dash.onProps(fromProps);
void start();
