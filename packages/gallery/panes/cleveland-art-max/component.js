// A Cleveland Museum of Art visit planner on its keyless Open Access API (CC0): one search call
// for up to 40 open-access works with their details (cached for an hour), filtered by words,
// department and what is on view, and a visit list in dash.storage sorted by gallery number.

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
const API = 'https://openaccess-api.clevelandart.org/api/artworks/';
const FIELDS = [
  'id',
  'title',
  'creation_date',
  'creators',
  'culture',
  'technique',
  'department',
  'type',
  'current_location',
  'did_you_know',
  'description',
  'url',
  'images',
].join(',');
const MAX_VISIT = 40;
let works = [];
let visit = [];
let current = null;
let tab = 'results';
let loadId = 0;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function thumb(o) {
  const url = String(o?.images?.web?.url ?? '');
  return url.startsWith('https://') ? url : '';
}

function creator(o) {
  const c = Array.isArray(o?.creators) ? o.creators[0] : null;
  return String(c?.description ?? '') || String(o?.culture?.[0] ?? '');
}

function slim(o) {
  return {
    id: Number(o.id),
    title: String(o.title || 'Untitled'),
    by: creator(o).replace(/\s*\(.*\)\s*$/u, ''),
    image: thumb(o),
    location: String(o.current_location ?? ''),
  };
}

/** Gallery number at the start of a location like "201 Neoclassical Painting", for sorting. */
function galleryNo(loc) {
  const m = /^(\d+)/u.exec(String(loc ?? ''));
  return m ? Number(m[1]) : Infinity;
}

async function get(params, id = '') {
  const res = await dash.fetch(`${API}${id}?${params}fields=${FIELDS}`, { cache: 3600 });
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

function failText(err) {
  return err?.status
    ? `The museum answered ${String(err.status)} — try again later.`
    : `Could not reach the Cleveland Museum of Art (${String(err?.code ?? 'error')}).`;
}

function row(item, full) {
  const li = el('li');
  const b = el('button', 'item');
  b.type = 'button';
  b.setAttribute('aria-pressed', String(current?.id === item.id));
  const im = el('img');
  im.alt = '';
  im.loading = 'lazy';
  if (item.image) im.src = item.image;
  b.append(
    im,
    el('span', 'name', item.title),
    el('span', 'sub', [item.by, item.location || 'Not on view'].filter(Boolean).join(' · ')),
  );
  b.addEventListener('click', () => {
    if (full) show(full);
    else void openSaved(item);
  });
  li.append(b);
  return li;
}

function renderList() {
  $('tab-results').setAttribute('aria-pressed', String(tab === 'results'));
  $('tab-visit').setAttribute('aria-pressed', String(tab === 'visit'));
  $('tab-visit').textContent = `Visit list · ${String(visit.length)}`;
  if (tab === 'visit') {
    const onView = visit.filter((v) => v.location).length;
    $('count').textContent = visit.length
      ? `${String(onView)} of ${String(visit.length)} on view, in gallery order`
      : '';
    const sorted = [...visit].sort((a, b) => galleryNo(a.location) - galleryNo(b.location));
    $('list').replaceChildren(
      ...(sorted.length
        ? sorted.map((v) =>
            row(
              v,
              works.find((w) => Number(w.id) === v.id),
            ),
          )
        : [
            el(
              'li',
              'empty',
              'Add works with “+ Visit list” to plan a walk through the galleries.',
            ),
          ]),
    );
    return;
  }
  $('list').replaceChildren(...works.map((o) => row(slim(o), o)));
}

function show(o) {
  current = slim(o);
  $('d-img').hidden = !current.image;
  if (current.image) $('d-img').src = current.image;
  $('d-img').alt = current.title;
  $('d-title').textContent = current.title;
  $('d-where').textContent = current.location
    ? `On view · Gallery ${current.location}`
    : 'Not on view right now';
  const facts = [
    ['Artist', creator(o)],
    ['Date', o.creation_date],
    ['Culture', Array.isArray(o.culture) ? o.culture.join('; ') : ''],
    ['Technique', o.technique],
    ['Type', o.type],
    ['Department', o.department],
  ].filter(([, v]) => v);
  $('d-facts').replaceChildren(
    ...facts.flatMap(([k, v]) => [el('dt', '', String(k)), el('dd', '', String(v))]),
  );
  $('d-fact').textContent = o.did_you_know ? `Did you know? ${String(o.did_you_know)}` : '';
  $('d-fact').hidden = !o.did_you_know;
  const desc = String(o.description ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
  // Descriptions can hold simple markup; parse it inertly and keep the text.
  const text = new DOMParser().parseFromString(desc, 'text/html').body.textContent ?? '';
  $('d-desc').textContent = text.length > 700 ? `${text.slice(0, 700)}…` : text;
  $('d-link').hidden = !String(o.url ?? '').startsWith('https://');
  if (!$('d-link').hidden) $('d-link').href = String(o.url);
  $('add').hidden = false;
  addButton();
  renderList();
}

function addButton() {
  const on = Boolean(current) && visit.some((v) => v.id === current.id);
  $('add').setAttribute('aria-pressed', String(on));
  $('add').textContent = on ? '✓ On visit list' : '+ Visit list';
}

async function openSaved(item) {
  try {
    const data = await get('', String(item.id));
    const o = data?.data?.id ? data.data : null;
    if (!o) return say('This work is no longer in the open-access collection.');
    // Keep the saved location current.
    visit = visit.map((v) => (v.id === item.id ? slim(o) : v));
    await dash.storage.set('visit', visit).catch(() => undefined);
    show(o);
  } catch (err) {
    say(failText(err));
  }
}

async function search() {
  const mine = ++loadId;
  const params = new URLSearchParams({ cc0: '1', has_image: '1', limit: '40' });
  const q = String($('q').value).trim();
  if (q) params.set('q', q);
  else params.set('highlight', '1');
  const dept = String($('dept').value);
  if (dept && dept !== 'Any department') params.set('department', dept);
  if ($('onview').checked) params.set('currently_on_view', '1');
  try {
    const data = await get(`${params.toString()}&`);
    if (mine !== loadId) return;
    works = (Array.isArray(data?.data) ? data.data : []).filter((o) => thumb(o));
    const total = Number(data?.info?.total) || works.length;
    tab = 'results';
    $('count').textContent = works.length
      ? `${String(works.length)} of ${total.toLocaleString()} ${q ? `for “${q}”` : 'highlights'}`
      : '';
    say(works.length ? '' : 'Nothing open-access matches. Try other words or turn off On view.');
    if (works[0] && (!current || !works.some((w) => Number(w.id) === current.id))) show(works[0]);
    else renderList();
  } catch (err) {
    if (mine === loadId) say(failText(err));
  }
}

function fromProps() {
  $('dept').value = String(dash.props.department ?? 'Any department');
  $('onview').checked = dash.props.onView !== false;
  void search();
}

$('dept').replaceChildren(
  ...[
    'Any department',
    'African Art',
    'American Painting and Sculpture',
    'Art of the Americas',
    'Chinese Art',
    'Contemporary Art',
    'Decorative Art and Design',
    'Drawings',
    'Egyptian and Ancient Near Eastern Art',
    'European Painting and Sculpture',
    'Greek and Roman Art',
    'Indian and South East Asian Art',
    'Islamic Art',
    'Japanese Art',
    'Korean Art',
    'Medieval Art',
    'Modern European Painting and Sculpture',
    'Oceania',
    'Performing Arts, Music, & Film',
    'Photography',
    'Prints',
    'Textiles',
  ].map((n) => {
    const o = el('option', '', n);
    o.value = n;
    return o;
  }),
);
$('search').addEventListener('submit', (e) => {
  e.preventDefault();
  void search();
});
$('dept').addEventListener('change', () => void search());
$('onview').addEventListener('change', () => void search());
$('tab-results').addEventListener('click', () => {
  tab = 'results';
  renderList();
});
$('tab-visit').addEventListener('click', () => {
  tab = 'visit';
  renderList();
});
$('add').addEventListener('click', async () => {
  if (!current) return;
  const on = visit.some((v) => v.id === current.id);
  if (!on && visit.length >= MAX_VISIT)
    return say(`The visit list holds up to ${String(MAX_VISIT)} works.`);
  visit = on ? visit.filter((v) => v.id !== current.id) : [...visit, current];
  addButton();
  renderList();
  await dash.storage
    .set('visit', visit)
    .catch((err) => say(`Not saved (${String(err?.code ?? 'error')}).`));
});
dash.onProps(fromProps);

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('visit');
    if (Array.isArray(saved))
      visit = saved.filter((v) => v && Number.isFinite(v.id)).slice(0, MAX_VISIT);
  } catch {
    // empty visit list
  }
  $('dept').value = String(dash.props.department ?? 'Any department');
  $('onview').checked = dash.props.onView !== false;
  // Hourly, refresh the results so "on view" stays current (each search is cached for an hour).
  dash.refresh(3600, () => {
    if (tab === 'results') void search();
  });
}

void start();
