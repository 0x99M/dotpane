// Upcoming movies, trending movies and TV (today or this week) from TMDB, and a watchlist kept
// in dash.storage. A tab asks TMDB when it is opened, at most once an hour per tab.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
/** @type {(sel: string) => any[]} */
const queryAll = (sel) => [...document.querySelectorAll(sel)];
const IMG = 'https://image.tmdb.org/t/p/';
const HOUR = 3_600_000;
const MAX_SAVED = 200;

let tab = 'upcoming';
let span = 'day';
const loaded = new Map(); // "tab|window|region|language" → { at, items }
const saved = /** @type {any} */ (await dash.storage.get('watchlist').catch(() => undefined));
let watchlist = Array.isArray(saved) ? saved.filter((w) => w && typeof w.key === 'string') : [];

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

const poster = (path, size) =>
  typeof path === 'string' && /^\/[\w.-]+$/.test(path) ? `${IMG}${size}${path}` : '';

function dayOf(iso) {
  const [y, m, d] = String(iso ?? '')
    .slice(0, 10)
    .split('-')
    .map(Number);
  return y && m && d ? new Date(y, m - 1, d).getTime() : NaN;
}

const dateText = (time) =>
  Number.isFinite(time)
    ? new Date(time).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' })
    : 'Date not set';

function item(raw, type) {
  return {
    key: `${type}:${Number(raw.id)}`,
    type,
    title: String(raw.title ?? raw.name ?? 'Untitled'),
    time: dayOf(raw.release_date ?? raw.first_air_date),
    poster: typeof raw.poster_path === 'string' ? raw.poster_path : '',
    vote: Number.isFinite(raw.vote_average) ? raw.vote_average : null,
  };
}

function settings() {
  const region = String(dash.props.region ?? '')
    .trim()
    .toUpperCase();
  const language = String(dash.props.language ?? '').trim() || 'en-US';
  return { region: /^[A-Z]{2}$/.test(region) ? region : '', language };
}

function url() {
  const { region, language } = settings();
  const q = new URLSearchParams({ language });
  if (tab === 'upcoming') {
    q.set('page', '1');
    if (region) q.set('region', region);
    return `https://api.themoviedb.org/3/movie/upcoming?${q}`;
  }
  return `https://api.themoviedb.org/3/trending/${tab === 'tv' ? 'tv' : 'movie'}/${span}?${q}`;
}

async function fetchTab() {
  const key = `${tab}|${tab === 'upcoming' ? '' : span}|${JSON.stringify(settings())}`;
  const hit = loaded.get(key);
  if (hit && Date.now() - hit.at < HOUR) return hit.items;
  const res = await dash.fetch(url(), {
    headers: { accept: 'application/json', authorization: 'Bearer {{secrets.TMDB_READ_TOKEN}}' },
    cache: 3600,
  });
  if (res.status === 401) throw new Error('TMDB answered 401 — check the read access token.');
  if (!res.ok) throw new Error(`TMDB answered ${res.status} — trying again later.`);
  const data = /** @type {any} */ (await res.json());
  const type = tab === 'tv' ? 'tv' : 'movie';
  let items = (Array.isArray(data?.results) ? data.results : []).map((r) => item(r, type));
  if (tab === 'upcoming') {
    const today = new Date().setHours(0, 0, 0, 0);
    items = items.filter((m) => m.time >= today).sort((a, b) => a.time - b.time);
  }
  loaded.set(key, { at: Date.now(), items });
  return items;
}

let timer;
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage
      .set('watchlist', watchlist)
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

function toggle(it) {
  const at = watchlist.findIndex((w) => w.key === it.key);
  if (at >= 0) watchlist.splice(at, 1);
  else {
    if (watchlist.length >= MAX_SAVED) return say(`The watchlist holds ${MAX_SAVED} titles.`);
    watchlist.push({ ...it, seen: false, added: Date.now() });
  }
  save();
}

function card(it) {
  const li = document.createElement('li');
  li.className = 'card';
  const img = document.createElement('img');
  img.alt = '';
  const src = poster(it.poster, 'w185');
  if (src) img.src = src;
  const star = document.createElement('button');
  star.type = 'button';
  star.className = 'star';
  const sync = () => {
    const on = watchlist.some((w) => w.key === it.key);
    star.setAttribute('aria-pressed', String(on));
    star.textContent = on ? '★' : '☆';
    star.setAttribute(
      'aria-label',
      `${on ? 'Remove' : 'Add'} ${it.title} ${on ? 'from' : 'to'} the watchlist`,
    );
  };
  star.addEventListener('click', () => {
    toggle(it);
    sync();
    $('count').textContent = watchlist.length ? `· ${watchlist.length}` : '';
  });
  sync();
  const title = document.createElement('p');
  title.className = 'title';
  title.textContent = it.title;
  title.title = it.title;
  const sub = document.createElement('p');
  sub.className = 'sub';
  sub.textContent = `${dateText(it.time)}${it.vote ? ` · ★ ${it.vote.toFixed(1)}` : ''}`;
  li.append(img, star, title, sub);
  return li;
}

function renderWatchlist() {
  const sorted = [...watchlist].sort(
    (a, b) => Number(a.seen) - Number(b.seen) || (a.time || 0) - (b.time || 0),
  );
  $('watch').replaceChildren(
    ...sorted.map((it) => {
      const li = document.createElement('li');
      li.classList.toggle('seen', Boolean(it.seen));
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = Boolean(it.seen);
      box.setAttribute('aria-label', `Seen ${it.title}`);
      box.addEventListener('change', () => {
        it.seen = box.checked;
        save();
        renderWatchlist();
      });
      const img = document.createElement('img');
      img.alt = '';
      const src = poster(it.poster, 'w92');
      if (src) img.src = src;
      const text = document.createElement('div');
      const title = document.createElement('p');
      title.className = 'title';
      title.textContent = it.title;
      const sub = document.createElement('p');
      sub.className = 'sub';
      sub.textContent = `${it.type === 'tv' ? 'TV' : 'Movie'} · ${dateText(it.time)}`;
      text.append(title, sub);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${it.title}`);
      remove.addEventListener('click', () => {
        watchlist = watchlist.filter((w) => w.key !== it.key);
        save();
        render();
      });
      li.append(box, img, text, remove);
      return li;
    }),
  );
  if (watchlist.length === 0) say('Star a poster to add it to your watchlist.');
}

async function render() {
  for (const b of queryAll('[data-tab]'))
    b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const b of queryAll('[data-window]'))
    b.setAttribute('aria-pressed', String(b.dataset.window === span));
  $('window').hidden = tab === 'upcoming' || tab === 'watchlist';
  $('count').textContent = watchlist.length ? `· ${watchlist.length}` : '';
  $('grid').hidden = tab === 'watchlist';
  $('watch').hidden = tab !== 'watchlist';
  say('');
  if (tab === 'watchlist') return renderWatchlist();
  const want = `${tab}|${span}`;
  try {
    const items = await fetchTab();
    if (want !== `${tab}|${span}`) return; // the tab changed while waiting
    $('grid').replaceChildren(...items.map(card));
    if (items.length === 0) say('Nothing listed here right now.');
  } catch (err) {
    $('grid').replaceChildren();
    if (err?.code === 'PROXY_SECRET_NOT_BOUND') say('Add your TMDB read access token in settings.');
    else if (err?.code) say(`Could not reach TMDB (${err.code}).`);
    else say(err instanceof Error ? err.message : 'Something went wrong.');
  }
}

for (const b of queryAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = b.dataset.tab;
    void render();
  });
for (const b of queryAll('[data-window]'))
  b.addEventListener('click', () => {
    span = b.dataset.window;
    void render();
  });

dash.refresh(3600, render);
dash.onProps(() => void render());
