// A colour wall of the Art Institute of Chicago's public-domain works, from its keyless API: one
// search call for up to 40 works with all their details (cached for an hour), shown as thumbnails
// you can sort by the museum's main-colour data, by date or by relevance. Favourites live in
// dash.storage. With no search words the selection changes once a day.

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
const API = 'https://api.artic.edu/api/v1/artworks/search';
const KINDS = {
  Paintings: ['painting'],
  Prints: ['etching', 'woodblock print', 'lithograph', 'engraving', 'print', 'woodcut'],
  Drawings: ['pen and ink drawings', 'chalk', 'graphite', 'watercolor', 'drawings (visual works)'],
  Photographs: ['photograph', 'albumen silver print', 'photography'],
  Textiles: ['textile'],
};
const FIELDS = [
  'id',
  'title',
  'artist_display',
  'date_display',
  'date_start',
  'medium_display',
  'dimensions',
  'place_of_origin',
  'department_title',
  'credit_line',
  'image_id',
  'is_on_view',
  'gallery_title',
  'color',
  'short_description',
  'thumbnail',
].join(',');
const MAX_FAVS = 60;
let iiif = 'https://www.artic.edu/iiif/2';
let works = [];
let favs = [];
let current = null;
let day = '';
let loadId = 0;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function today() {
  const d = new Date();
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function seed(text) {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function hsl(c) {
  const h = Number(c?.h);
  const s = Number(c?.s);
  const l = Number(c?.l);
  return [h, s, l].every(Number.isFinite) ? `hsl(${String(h)} ${String(s)}% ${String(l)}%)` : '';
}

/** A plain name for the museum's HSL main colour, such as "dark blue". */
function colourName(c) {
  const h = Number(c?.h);
  const s = Number(c?.s);
  const l = Number(c?.l);
  if (s < 12) return l > 80 ? 'off-white' : l < 25 ? 'near black' : 'grey';
  const names = [
    [15, 'red'],
    [40, 'orange'],
    [65, 'yellow'],
    [160, 'green'],
    [200, 'teal'],
    [255, 'blue'],
    [290, 'violet'],
    [335, 'magenta'],
    [361, 'red'],
  ];
  const name = names.find(([max]) => h < Number(max))?.[1] ?? 'red';
  return `${l > 70 ? 'light ' : l < 30 ? 'dark ' : ''}${String(name)}`;
}

function img(id, size) {
  return `${iiif}/${encodeURIComponent(String(id))}/full/${size},/0/default.jpg`;
}

function slim(o) {
  return {
    id: Number(o.id),
    imageId: String(o.image_id ?? ''),
    title: String(o.title || 'Untitled'),
    artist: String(o.artist_display ?? '').split('\n')[0],
    color: hsl(o.color),
  };
}

/** Sorting by colour: greys last, then by hue, light before dark. */
function hueKey(o) {
  const s = Number(o.color?.s);
  const h = Number(o.color?.h);
  if (!Number.isFinite(h) || !Number.isFinite(s)) return 1000;
  return s < 12 ? 400 + (100 - Number(o.color?.l)) : h;
}

function sorted() {
  const sort = String($('sort').value);
  const list = [...works];
  if (sort === 'colour') list.sort((a, b) => hueKey(a) - hueKey(b));
  if (sort === 'date')
    list.sort((a, b) => (Number(a.date_start) || 9999) - (Number(b.date_start) || 9999));
  return list;
}

function renderWall() {
  $('wall').replaceChildren(
    ...sorted().map((o) => {
      const li = el('li');
      const b = el('button', 'tile');
      b.type = 'button';
      b.title = `${String(o.title || 'Untitled')}${o.date_display ? `, ${String(o.date_display)}` : ''}`;
      b.setAttribute('aria-pressed', String(current?.id === Number(o.id)));
      const c = hsl(o.color);
      if (c) b.style.borderColor = c;
      const im = el('img');
      im.alt = String(o.title || 'Untitled');
      im.loading = 'lazy';
      im.src = img(o.image_id, 200);
      b.append(im);
      b.addEventListener('click', () => {
        show(o);
        renderWall();
      });
      li.append(b);
      return li;
    }),
  );
}

function show(o) {
  current = slim(o);
  $('d-img').hidden = false;
  $('d-img').src = img(o.image_id, 843);
  $('d-img').alt = String(o.thumbnail?.alt_text || current.title);
  $('d-title').textContent = current.title;
  $('d-artist').textContent =
    String(o.artist_display ?? '').replace(/\n/gu, ' · ') || 'Unknown artist';
  const facts = [
    ['Date', o.date_display],
    ['Medium', o.medium_display],
    ['Size', o.dimensions],
    ['From', o.place_of_origin],
    ['Department', o.department_title],
    ['On view', o.is_on_view ? o.gallery_title || 'Yes' : ''],
    ['Credit', o.credit_line],
  ].filter(([, v]) => v);
  const rows = facts.flatMap(([k, v]) => [el('dt', '', String(k)), el('dd', '', String(v))]);
  if (current.color) {
    const dd = el('dd');
    const dot = el('span', 'dot');
    dot.style.background = current.color;
    dd.append(dot, document.createTextNode(` ${colourName(o.color)}`));
    rows.push(el('dt', '', 'Main colour'), dd);
  }
  $('d-facts').replaceChildren(...rows);
  $('d-desc').textContent = String(o.short_description ?? '');
  $('d-link').hidden = false;
  $('d-link').href = `https://www.artic.edu/artworks/${String(o.id)}`;
  $('fav').hidden = false;
  favButton();
}

function favButton() {
  const kept = Boolean(current) && favs.some((f) => f.id === current.id);
  $('fav').setAttribute('aria-pressed', String(kept));
  $('fav').textContent = kept ? '♥ Kept' : '♡ Keep';
}

function renderFavs() {
  $('favs-title').textContent = `Favourites · ${String(favs.length)}`;
  if (favs.length === 0) {
    $('favs').replaceChildren(el('li', 'small', 'Press Keep on a work you like to save it here.'));
    return;
  }
  $('favs').replaceChildren(
    ...favs.map((f) => {
      const li = el('li');
      const b = el('button', 'fav');
      b.type = 'button';
      b.title = `${f.title}${f.artist ? ` — ${f.artist}` : ''}`;
      const im = el('img');
      im.alt = f.title;
      im.src = img(f.imageId, 200);
      b.append(im);
      b.addEventListener('click', () => {
        const inWall = works.find((w) => Number(w.id) === f.id);
        if (inWall) {
          show(inWall);
          renderWall();
        } else void openFav(f);
      });
      li.append(b);
      return li;
    }),
  );
}

async function openFav(f) {
  try {
    const res = await dash.fetch(
      `https://api.artic.edu/api/v1/artworks/${String(f.id)}?fields=${FIELDS}`,
      { cache: 3600 },
    );
    if (!res.ok) return say(`The Art Institute answered ${String(res.status)}.`);
    /** @type {any} */
    const data = await res.json();
    if (data?.data?.image_id) show(data.data);
  } catch (err) {
    say(`Could not reach the Art Institute (${String(err?.code ?? 'error')}).`);
  }
}

async function search() {
  const mine = ++loadId;
  const q = String($('q').value).trim();
  const kind = KINDS[String($('kind').value)];
  /** @type {any[]} */
  const filter = [{ term: { is_public_domain: true } }, { exists: { field: 'image_id' } }];
  if (kind) filter.push({ terms: { 'classification_title.keyword': kind } });
  if ($('onview').checked) filter.push({ term: { is_on_view: true } });
  /** @type {any} */
  const body = { query: { bool: { filter } } };
  if (q) body.q = q;
  // Without words, start somewhere new each day (the API serves the first 1,000 results).
  const page = q
    ? 1
    : (seed(`${today()}${String($('kind').value)}${String($('onview').checked)}`) % 20) + 1;
  try {
    let data = await get(body, page);
    if (!q && Array.isArray(data?.data) && data.data.length === 0) data = await get(body, 1);
    if (mine !== loadId) return;
    if (String(data?.config?.iiif_url ?? '').startsWith('https://'))
      iiif = String(data.config.iiif_url);
    works = (Array.isArray(data?.data) ? data.data : []).filter((o) => o?.image_id);
    const total = Number(data?.pagination?.total) || works.length;
    $('count').textContent = works.length
      ? `${String(works.length)} of ${total.toLocaleString()} public-domain works${q ? ` for “${q}”` : ''}`
      : '';
    if (works.length === 0) {
      $('wall').replaceChildren();
      return say(
        q ? `Nothing in the public domain matches “${q}”.` : 'Nothing found with these filters.',
      );
    }
    say('');
    if (!current || !works.some((w) => Number(w.id) === current.id)) show(works[0]);
    renderWall();
  } catch (err) {
    if (mine !== loadId) return;
    say(
      err?.status
        ? `The Art Institute answered ${String(err.status)} — try again later.`
        : `Could not reach the Art Institute (${String(err?.code ?? 'error')}).`,
    );
  }
}

async function get(body, page) {
  const params = encodeURIComponent(JSON.stringify(body));
  const res = await dash.fetch(
    `${API}?params=${params}&limit=40&page=${String(page)}&fields=${FIELDS}`,
    {
      cache: 3600,
    },
  );
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

async function tick() {
  if (day === today()) return;
  day = today();
  await search();
}

$('kind').replaceChildren(
  ...['Any kind', ...Object.keys(KINDS)].map((n) => {
    const o = el('option', '', n);
    o.value = n;
    return o;
  }),
);
$('kind').value = 'Paintings';
$('q').value = String(dash.props.query ?? '');
$('search').addEventListener('submit', (e) => {
  e.preventDefault();
  void search();
});
$('kind').addEventListener('change', () => void search());
$('onview').addEventListener('change', () => void search());
$('sort').addEventListener('change', renderWall);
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
dash.onProps(() => {
  $('q').value = String(dash.props.query ?? '');
  void search();
});

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('favs');
    if (Array.isArray(saved)) favs = saved.filter((f) => f && Number.isFinite(f.id) && f.imageId);
  } catch {
    // no favourites yet
  }
  renderFavs();
  dash.refresh(3600, tick);
}

void start();
