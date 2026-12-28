// The Rijksmuseum's open collection by maker, from its keyless open data: one search call (up to
// 100 matches), then each work's record 12 at a time (cached for an hour), laid out on a timeline
// by year with a detail panel. Favourites live in dash.storage.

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
const DATA = 'https://data.rijksmuseum.nl';
const SVG = 'http://www.w3.org/2000/svg';
const PAGE = 12;
const MAX_FAVS = 60;
let ids = [];
let total = 0;
let works = [];
let current = null;
let favs = [];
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

function english(v) {
  if (typeof v === 'string') return v;
  const list = Array.isArray(v) ? v : [v];
  const en = list.find((x) => x?.['@language'] === 'en') ?? list[0];
  return String(en?.['@value'] ?? '');
}

async function get(url) {
  const res = await dash.fetch(url, { cache: 3600 });
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

function size(url, w) {
  return url.replace('/full/max/', `/full/${String(w)},/`);
}

function record(id, o) {
  const image = String(o?.relation?.['@id'] ?? '');
  const rights = String(o?.rights?.['@id'] ?? '');
  const date = String(o?.date ?? '');
  const year = Number(/\d{4}/u.exec(date)?.[0]);
  const number = String(o?.identifier ?? '');
  return {
    id,
    title: String(o?.title || 'Zonder titel'),
    maker: []
      .concat(o?.creator ?? [])
      .map((c) => String(c?.title ?? ''))
      .filter(Boolean)
      .join(', '),
    date,
    year: Number.isFinite(year) ? year : null,
    image: image.startsWith('https://') ? image : '',
    open: /publicdomain\/(mark|zero)/u.test(rights),
    kind: english(o?.type?.title),
    materials: []
      .concat(o?.format ?? [])
      .map((f) => english(f?.title))
      .filter(Boolean)
      .join(', '),
    depicted: []
      .concat(o?.subject ?? [])
      .map((s) => String(s?.title ?? ''))
      .filter(Boolean)
      .slice(0, 6)
      .join(', '),
    desc: String(o?.description ?? ''),
    number,
    url: number ? `https://www.rijksmuseum.nl/en/collection/${encodeURIComponent(number)}` : '',
  };
}

function renderTimeline() {
  const svg = $('timeline');
  const dated = works.filter((w) => w.year);
  svg.replaceChildren();
  if (dated.length === 0) {
    svg.setAttribute('aria-label', 'Works by year: no dated works yet');
    return;
  }
  const min = Math.min(...dated.map((w) => w.year));
  const max = Math.max(...dated.map((w) => w.year));
  const span = Math.max(1, max - min);
  const x = (y) => 20 + ((y - min) / span) * 560;
  const make = (tag, attrs) => {
    const n = /** @type {SVGElement} */ (document.createElementNS(SVG, tag));
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    return n;
  };
  svg.append(
    make('line', { x1: 20, x2: 580, y1: 22, y2: 22, stroke: 'currentColor', 'stroke-width': 1 }),
  );
  for (const [y, anchor] of [
    [min, 'start'],
    [max, 'end'],
  ]) {
    const t = make('text', {
      x: x(Number(y)),
      y: 42,
      'text-anchor': anchor,
      'font-size': 11,
      fill: 'currentColor',
    });
    t.textContent = String(y);
    svg.append(t);
  }
  const stack = new Map();
  for (const w of dated) {
    const key = Math.round(x(w.year) / 8);
    const n = stack.get(key) ?? 0;
    stack.set(key, n + 1);
    const on = current?.id === w.id;
    const c = make('circle', {
      cx: x(w.year),
      cy: 22 - n * 7,
      r: on ? 5 : 3.5,
      fill: on ? '#c9f24d' : 'currentColor',
      stroke: '#1a1c1f',
      'stroke-width': on ? 1.5 : 0,
    });
    const title = make('title', {});
    title.textContent = `${w.title} (${String(w.year)})`;
    c.append(title);
    svg.append(c);
  }
  svg.setAttribute('aria-label', `Works by year, ${String(min)} to ${String(max)}`);
}

function renderGrid() {
  const sorted = [...works].sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
  $('grid').replaceChildren(
    ...sorted.map((w) => {
      const li = el('li');
      const b = el('button', 'tile');
      b.type = 'button';
      b.title = `${w.title}${w.date ? `, ${w.date}` : ''}`;
      b.setAttribute('aria-pressed', String(current?.id === w.id));
      if (w.image && w.open) {
        const im = el('img');
        im.alt = w.title;
        im.loading = 'lazy';
        im.src = size(w.image, 200);
        b.append(im);
      } else b.append(el('span', 'noimg', 'No open image'));
      b.append(el('span', 'year', w.year ? String(w.year) : '—'));
      b.addEventListener('click', () => show(w));
      li.append(b);
      return li;
    }),
  );
  $('count').textContent = total
    ? `${String(works.length)} of ${total.toLocaleString()} works${total > ids.length ? ` (first ${String(ids.length)} listed)` : ''}`
    : '';
  $('more').hidden = works.length >= ids.length;
}

function show(w) {
  current = w;
  const open = w.image && w.open;
  $('d-img').hidden = !open;
  if (open) $('d-img').src = size(w.image, 800);
  $('d-img').alt = w.title;
  $('d-title').textContent = w.title;
  $('d-maker').textContent = w.maker || 'Unknown maker';
  const facts = [
    ['Date', w.date],
    ['Kind', w.kind],
    ['Materials', w.materials],
    ['Depicted', w.depicted],
    ['Object', w.number],
    ['Image', open ? 'Public domain' : 'Not open'],
  ].filter(([, v]) => v);
  $('d-facts').replaceChildren(...facts.flatMap(([k, v]) => [el('dt', '', k), el('dd', '', v)]));
  $('d-desc').textContent = w.desc.length > 600 ? `${w.desc.slice(0, 600)}…` : w.desc;
  $('d-link').hidden = !w.url;
  if (w.url) $('d-link').href = w.url;
  $('fav').hidden = !open;
  favButton();
  renderGrid();
  renderTimeline();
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
      b.title = `${f.title}${f.maker ? ` — ${f.maker}` : ''}`;
      const im = el('img');
      im.alt = f.title;
      if (String(f.image).startsWith('https://')) im.src = size(String(f.image), 200);
      b.append(im);
      b.addEventListener('click', () => show(f));
      li.append(b);
      return li;
    }),
  );
}

async function loadMore(mine) {
  $('more').disabled = true;
  const next = ids.slice(works.length, works.length + PAGE);
  for (const id of next) {
    const o = await get(`${DATA}/${id}?_profile=dc`).catch(() => null);
    if (mine !== loadId) return;
    if (o) works.push(record(id, o));
    renderGrid();
  }
  $('more').disabled = false;
  renderTimeline();
  if (!current && works[0]) show(works.find((w) => w.image && w.open) ?? works[0]);
}

async function search() {
  const mine = ++loadId;
  const params = new URLSearchParams({ imageAvailable: 'true' });
  const maker = String($('maker').value).trim();
  const words = String($('words').value).trim();
  if (maker) params.set('creator', maker);
  if (words) params.set('title', words);
  if ($('type').value) params.set('type', String($('type').value));
  if (!maker && !words) return say('Type a maker or title words to search.');
  works = [];
  current = null;
  say('Searching…');
  try {
    const found = await get(`${DATA}/search/collection?${params.toString()}`);
    if (mine !== loadId) return;
    ids = (Array.isArray(found?.orderedItems) ? found.orderedItems : [])
      .map((x) =>
        String(x?.id ?? '')
          .split('/')
          .pop(),
      )
      .filter((id) => /^\d+$/u.test(String(id)));
    total = Number(found?.partOf?.totalItems) || ids.length;
    renderGrid();
    renderTimeline();
    if (ids.length === 0) return say('Nothing with an image matches. Try the maker’s full name.');
    say('');
    await loadMore(mine);
  } catch (err) {
    if (mine !== loadId) return;
    say(
      err?.status
        ? `The Rijksmuseum answered ${String(err.status)} — try again later.`
        : `Could not reach the Rijksmuseum (${String(err?.code ?? 'error')}).`,
    );
  }
}

$('search').addEventListener('submit', (e) => {
  e.preventDefault();
  void search();
});
$('type').addEventListener('change', () => void search());
$('more').addEventListener('click', () => void loadMore(loadId));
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
  $('maker').value = String(dash.props.maker ?? '');
  void search();
});

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('favs');
    if (Array.isArray(saved)) favs = saved.filter((f) => f && typeof f.id === 'string' && f.image);
  } catch {
    // no favourites yet
  }
  renderFavs();
  $('maker').value = String(dash.props.maker ?? 'Johannes Vermeer');
  // The collection rarely changes: search when the pane opens, then once a day and on demand.
  dash.refresh(86400, search);
}

void start();
